import crypto from 'node:crypto';
import { ethers } from 'ethers';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import User from '../models/User.js';
import WalletChallenge from '../models/WalletChallenge.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function getAppDomain() {
  try {
    return new URL(env.clientOrigin).host;
  } catch {
    return 'localhost:5173';
  }
}

function buildChallengeMessage({ domain, identityId, walletAddress, nonce, issuedAt, expiresAt }) {
  return [
    'AegisChain Identity Verification',
    '',
    `Domain: ${domain}`,
    `AegisChain DID: ${identityId}`,
    `Wallet Address: ${walletAddress}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expires At: ${expiresAt.toISOString()}`,
    '',
    'Sign this message to link your Ethereum wallet to your AegisChain identity. No gas or on-chain transaction is required.',
  ].join('\n');
}

// POST /api/wallet/challenge - protected: issue a single-use, expiring EIP-191 challenge
export const createChallenge = asyncHandler(async (req, res) => {
  const { walletAddress } = req.body || {};

  if (typeof walletAddress !== 'string' || !walletAddress.trim() || !ethers.isAddress(walletAddress.trim())) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Provide a valid Ethereum wallet address (0x...).', {
      walletAddress: 'Enter a valid Ethereum address.',
    });
  }

  if (req.user.walletAddress) {
    throw new ApiError(
      409,
      'ACCOUNT_ALREADY_LINKED',
      'Your AegisChain account already has a linked Ethereum wallet.'
    );
  }

  const checksummedAddress = ethers.getAddress(walletAddress.trim());

  if (await User.exists({ walletAddress: checksummedAddress })) {
    throw new ApiError(
      409,
      'WALLET_ALREADY_LINKED',
      'This Ethereum wallet is already linked to another AegisChain account.'
    );
  }

  // Replace any prior unused challenges for this user so only the latest is active.
  await WalletChallenge.deleteMany({ userId: req.user._id, usedAt: null });

  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MS);
  const nonce = crypto.randomBytes(32).toString('hex');
  const domain = getAppDomain();

  const message = buildChallengeMessage({
    domain,
    identityId: req.user.identityId,
    walletAddress: checksummedAddress,
    nonce,
    issuedAt,
    expiresAt,
  });

  const challenge = await WalletChallenge.create({
    userId: req.user._id,
    walletAddress: checksummedAddress,
    nonce,
    message,
    issuedAt,
    expiresAt,
  });

  res.status(201).json({
    challengeId: String(challenge._id),
    walletAddress: checksummedAddress,
    message,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });
});

// POST /api/wallet/verify - protected: verify EIP-191 signature, consume challenge atomically, link wallet
export const verifyChallenge = asyncHandler(async (req, res) => {
  const { challengeId, signature } = req.body || {};

  if (typeof challengeId !== 'string' || !mongoose.isValidObjectId(challengeId)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A valid challengeId is required.');
  }
  if (typeof signature !== 'string' || !signature.trim()) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A wallet signature is required.');
  }

  if (req.user.walletAddress) {
    throw new ApiError(
      409,
      'ACCOUNT_ALREADY_LINKED',
      'Your AegisChain account already has a linked Ethereum wallet.'
    );
  }

  const challenge = await WalletChallenge.findOne({ _id: challengeId, userId: req.user._id });
  if (!challenge) {
    throw new ApiError(404, 'CHALLENGE_NOT_FOUND', 'Wallet verification challenge not found.');
  }
  if (challenge.usedAt !== null) {
    throw new ApiError(409, 'CHALLENGE_ALREADY_USED', 'This verification challenge has already been used. Request a new one.');
  }
  if (challenge.expiresAt <= new Date()) {
    throw new ApiError(400, 'CHALLENGE_EXPIRED', 'This verification challenge has expired. Request a new one.');
  }

  // Verify EIP-191 signature BEFORE atomically consuming the challenge.
  let recoveredAddress;
  try {
    recoveredAddress = ethers.getAddress(ethers.verifyMessage(challenge.message, signature.trim()));
  } catch {
    throw new ApiError(401, 'INVALID_SIGNATURE', 'The wallet signature could not be verified.');
  }

  if (recoveredAddress !== challenge.walletAddress) {
    throw new ApiError(401, 'INVALID_SIGNATURE', 'Signature does not match the challenged wallet address.');
  }

  // Atomically consume the challenge so concurrent requests cannot reuse it.
  const consumed = await WalletChallenge.findOneAndUpdate(
    {
      _id: challenge._id,
      userId: req.user._id,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { $set: { usedAt: new Date() } },
    { new: true }
  );

  if (!consumed) {
    throw new ApiError(
      409,
      'CHALLENGE_ALREADY_USED',
      'This verification challenge is no longer valid or was already used.'
    );
  }

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: req.user._id,
      walletAddress: { $exists: false },
    },
    {
      $set: {
        walletAddress: challenge.walletAddress,
        walletLinkedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!updatedUser) {
    throw new ApiError(
      409,
      'ACCOUNT_ALREADY_LINKED',
      'Your AegisChain account already has a linked Ethereum wallet.'
    );
  }

  res.json({
    message: 'Ethereum wallet verified and linked to your AegisChain identity.',
    user: updatedUser.toProfile(),
  });
});

/**
 * Computes the expected bytes32 commitment for a DID and optional 32-byte salt.
 * Uses unambiguous ABI encoding when salted; preserves legacy deterministic hash when salt is null.
 */
export function computeCommitment(identityId, salt = null) {
  if (!salt) {
    return ethers.keccak256(ethers.toUtf8Bytes(identityId));
  }
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(['string', 'bytes32'], [identityId, salt]);
  return ethers.keccak256(encoded);
}

// GET /api/wallet/commitment-salt - protected: returns ONLY the authenticated caller's own salt
export const getCommitmentSalt = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+commitmentSalt');
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }
  res.json({
    salt: user.commitmentSalt || null,
    commitmentRotatedAt: user.commitmentRotatedAt || null,
  });
});

// PUT /api/wallet/commitment-salt - protected: persists a new 32-byte salt for the caller's DID
export const saveCommitmentSalt = asyncHandler(async (req, res) => {
  const { salt } = req.body || {};
  if (typeof salt !== 'string' || !ethers.isHexString(salt.trim(), 32) || salt.trim().toLowerCase() === ethers.ZeroHash) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A valid non-zero 32-byte hex salt (0x...) is required.');
  }

  const normalizedSalt = salt.trim().toLowerCase();
  const rotatedAt = new Date();

  const updated = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { commitmentSalt: normalizedSalt, commitmentRotatedAt: rotatedAt } },
    { new: true }
  ).select('+commitmentSalt');

  res.json({
    message: 'Commitment salt saved.',
    salt: updated.commitmentSalt,
    commitmentRotatedAt: updated.commitmentRotatedAt,
    user: updated.toProfile(),
  });
});
