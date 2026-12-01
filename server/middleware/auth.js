import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';
import { ApiError, asyncHandler } from './errorHandler.js';

/**
 * Authentication middleware.
 * 1. Reads "Authorization: Bearer <token>"
 * 2. Verifies signature + expiry (HS256 only - prevents algorithm-confusion tricks)
 * 3. Takes the user id from the signed `sub` claim (never from client-supplied params)
 * 4. Confirms the user still exists in MongoDB
 * 5. Attaches the verified user to req.user
 * Authentication only proves WHO the caller is. Authorization (what they may do)
 * is a separate concern and is intentionally not implemented here.
 */
export const requireAuth = asyncHandler(async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new ApiError(401, 'MISSING_TOKEN', 'Authentication required.');
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new ApiError(401, 'TOKEN_EXPIRED', 'Your session has expired. Log in again.');
    }
    throw new ApiError(401, 'INVALID_TOKEN', 'Invalid authentication token.');
  }

  if (!mongoose.isValidObjectId(payload.sub)) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Invalid authentication token.');
  }
  const user = await User.findById(payload.sub);
  if (!user) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Invalid authentication token.');
  }

  req.user = user;
  req.auth = payload;
  next();
});

/**
 * Role-based authorization middleware.
 * Uses the freshly loaded MongoDB user (req.user.role) as the sole authority for roles.
 * Returns HTTP 401 if unauthenticated, and HTTP 403 if the user lacks the required role.
 */
export const requireRole = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    throw new ApiError(401, 'MISSING_TOKEN', 'Authentication required.');
  }
  if (!allowedRoles.includes(req.user.role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Access denied. You do not have permission to access this resource.');
  }
  next();
};

/**
 * Prevents browsers and shared proxies from caching sensitive authenticated responses.
 */
export function noStoreCache(_req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
