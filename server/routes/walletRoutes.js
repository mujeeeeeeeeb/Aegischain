import { Router } from 'express';
import { createChallenge, verifyChallenge } from '../controllers/walletController.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = Router();

router.post('/challenge', requireAuth, authLimiter, createChallenge);
router.post('/verify', requireAuth, authLimiter, verifyChallenge);

export default router;
