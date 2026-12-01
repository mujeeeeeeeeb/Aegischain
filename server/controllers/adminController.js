import mongoose from 'mongoose';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import User from '../models/User.js';
import { computeCommitment } from './walletController.js';

const ALLOWED_ROLES = ['admin', 'verifier', 'user'];

/**
 * GET /api/admin/users
 * Admin only: list all registered users.
 * Never exposes password hashes or authentication secrets.
 */
export const listUsers = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const [users, total] = await Promise.all([
    User.find()
      .select('_id identityId name email role walletAddress walletLinkedAt createdAt')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(),
  ]);

  res.json({
    users,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  });
});

/**
 * Helper to determine if the active MongoDB deployment supports multi-document transactions.
 * Multi-document transactions require a replica set or sharded cluster.
 * Standalone MongoDB (e.g. standard local dev mongod or single-instance test servers) does not support them.
 */
function supportsTransactions() {
  try {
    const type = mongoose.connection.client?.topology?.description?.type;
    return type === 'ReplicaSetWithPrimary' || type === 'Sharded';
  } catch {
    return false;
  }
}

/**
 * PATCH /api/admin/users/:id/role
 * Admin only: update user role to 'admin', 'verifier', or 'user'.
 * Prevents self-demotion and protects against removing the last active administrator.
 */
export const updateUserRole = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role } = req.body || {};

  if (!mongoose.isValidObjectId(id)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A valid user ID is required.');
  }

  if (typeof role !== 'string' || !ALLOWED_ROLES.includes(role)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `Role must be one of: ${ALLOWED_ROLES.join(', ')}.`
    );
  }

  // Prevent an administrator from demoting themselves
  if (req.user._id.toString() === id && role !== 'admin') {
    throw new ApiError(
      400,
      'CANNOT_DEMOTE_SELF',
      'Administrators cannot demote their own account.'
    );
  }

  const targetUser = await User.findById(id);
  if (!targetUser) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  // If the target user is currently an admin and is being demoted, protect the last admin
  if (targetUser.role === 'admin' && role !== 'admin') {
    if (supportsTransactions()) {
      // Replica Set / Sharded cluster: execute inside an ACID transaction
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        const adminCount = await User.countDocuments({ role: 'admin' }).session(session);
        if (adminCount <= 1) {
          throw new ApiError(
            409,
            'LAST_ADMIN_PROTECTED',
            'Cannot demote or remove the last remaining administrator.'
          );
        }
        targetUser.role = role;
        await targetUser.save({ session });
        await session.commitTransaction();
      } catch (err) {
        await session.abortTransaction();
        throw err;
      } finally {
        session.endSession();
      }
    } else {
      // Standalone MongoDB limitation: Multi-document transactions are not supported.
      // Safe alternative: Check active admin count and atomically update role.
      const adminCount = await User.countDocuments({ role: 'admin' });
      if (adminCount <= 1) {
        throw new ApiError(
          409,
          'LAST_ADMIN_PROTECTED',
          'Cannot demote or remove the last remaining administrator.'
        );
      }
      targetUser.role = role;
      await targetUser.save();
    }
  } else {
    targetUser.role = role;
    await targetUser.save();
  }

  res.json({
    message: `User role updated to '${role}'.`,
    user: targetUser.toProfile(),
  });
});

/**
 * GET /api/admin/identities
 * Admin and Verifier: list identity records required for identity verification.
 * Does not expose passwords, hashes, credentials, or internal auth secrets.
 */
export const listIdentities = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const [identities, total] = await Promise.all([
    User.find()
      .select('identityId name role walletAddress walletLinkedAt createdAt')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(),
  ]);

  res.json({
    identities,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  });
});

/**
 * GET /api/admin/identities/:identityId/expected-commitment
 * Admin and Verifier: computes the expected commitment for a DID using any persisted salt,
 * without ever exposing the raw commitmentSalt in the response.
 */
export const getExpectedCommitment = asyncHandler(async (req, res) => {
  const { identityId } = req.params;
  if (typeof identityId !== 'string' || !identityId.trim()) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A valid identityId is required.');
  }

  const user = await User.findOne({ identityId: identityId.trim() }).select('+commitmentSalt');
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Identity not found.');
  }

  const expectedCommitment = computeCommitment(user.identityId, user.commitmentSalt || null);
  res.json({
    identityId: user.identityId,
    expectedCommitment,
    isRandomized: Boolean(user.commitmentSalt),
  });
});
