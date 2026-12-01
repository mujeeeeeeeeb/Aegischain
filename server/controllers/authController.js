import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import User from '../models/User.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';

const BCRYPT_ROUNDS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Compared against when the email is unknown, so response time does not reveal whether an account exists.
const DUMMY_HASH = bcrypt.hashSync('aegischain-timing-equalizer', BCRYPT_ROUNDS);

const normalizeEmail = (email) => email.trim().toLowerCase();

function validateRegistration({ name, email, password }) {
  const fields = {};
  // typeof checks also block NoSQL-injection payloads such as { "email": { "$gt": "" } }
  if (typeof name !== 'string' || !name.trim()) fields.name = 'Full name is required.';
  else if (name.trim().length > 80) fields.name = 'Full name must be 80 characters or fewer.';

  if (typeof email !== 'string' || !email.trim()) fields.email = 'Email address is required.';
  else if (email.length > 254 || !EMAIL_RE.test(email.trim())) fields.email = 'Enter a valid email address.';

  if (typeof password !== 'string' || !password) fields.password = 'Password is required.';
  else if (password.length < 12 || password.length > 128) fields.password = 'Password must be 12–128 characters.';

  if (Object.keys(fields).length > 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', fields);
  }
}

// POST /api/auth/register - Objective 1: create a digital identity
export const register = asyncHandler(async (req, res) => {
  const body = req.body || {};
  validateRegistration(body);

  const email = normalizeEmail(body.email);
  if (await User.exists({ email })) {
    throw new ApiError(409, 'EMAIL_EXISTS', 'An identity with this email already exists.');
  }

  const identityId = `did:aegischain:${crypto.randomUUID()}`;
  const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
  // Public registration strictly assigns 'user' role; ignore any client-supplied role.
  const user = await User.create({
    identityId,
    name: body.name.trim(),
    email,
    passwordHash,
    role: 'user',
  });

  // Never return passwordHash.
  res.status(201).json({
    message: 'Registration successful.',
    user: { identityId: user.identityId, name: user.name, email: user.email, role: user.role },
  });
});

// POST /api/auth/login - Objective 2: verify credentials and issue a short-lived JWT
export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Email and password are required.');
  }

  const user = await User.findOne({ email: normalizeEmail(email) }).select('+passwordHash');
  const passwordOk = await bcrypt.compare(password.slice(0, 128), user ? user.passwordHash : DUMMY_HASH);

  // Same generic response for unknown email and wrong password.
  if (!user || !passwordOk) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  // The JWT is SIGNED, not encrypted: anyone holding it can read the payload, so it carries only ids.
  const token = jwt.sign({ identityId: user.identityId }, env.jwtSecret, {
    algorithm: 'HS256',
    subject: String(user._id),
    expiresIn: env.jwtExpiresIn,
  });

  res.json({
    message: 'Login successful.',
    token,
    tokenType: 'Bearer',
    expiresIn: env.jwtExpiresIn,
    user: user.toProfile(),
  });
});

// GET /api/auth/me - protected: returns the verified caller's safe profile
export const me = (req, res) => {
  res.json({
    user: req.user.toProfile(),
    session: { expiresAt: new Date(req.auth.exp * 1000).toISOString() },
  });
};
