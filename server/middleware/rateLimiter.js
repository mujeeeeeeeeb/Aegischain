import rateLimit from 'express-rate-limit';

// Basic brute-force protection for login/register (per IP).
// Skipped during automated tests to avoid artificial 429 throttling across test suites.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10000 : 30,
  skip: () => process.env.NODE_ENV === 'test',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a few minutes and try again.' },
    }),
});

// Rate limiting for IPFS document retrieval/deletion/listing endpoints.
export const documentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10000 : 60,
  skip: () => process.env.NODE_ENV === 'test',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Too many document requests. Wait a few minutes and try again.' },
    }),
});

// Stricter rate limiting specifically for encrypted document uploads (15 uploads / 15 min per user).
export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10000 : 15,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => (req.user?._id ? `user:${String(req.user._id)}` : req.ip),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Upload limit reached. Wait a few minutes before uploading more documents.' },
    }),
});

// Rate limiting for administrative endpoints.
export const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10000 : 120,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => (req.user?._id ? `user:${String(req.user._id)}` : req.ip),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Too many admin requests. Wait a few minutes and try again.' },
    }),
});
