import { Router } from 'express';
import {
  createChallenge,
  getCommitmentSalt,
  saveCommitmentSalt,
  verifyChallenge,
} from '../controllers/walletController.js';
import { noStoreCache, requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = Router();

router.use(requireAuth, noStoreCache);

router.post('/challenge', authLimiter, createChallenge);
router.post('/verify', authLimiter, verifyChallenge);
router.get('/commitment-salt', authLimiter, getCommitmentSalt);
router.put('/commitment-salt', authLimiter, saveCommitmentSalt);

export default router;
