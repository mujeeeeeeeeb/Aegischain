import { Router } from 'express';
import {
  getExpectedCommitment,
  listIdentities,
  listUsers,
  updateUserRole,
} from '../controllers/adminController.js';
import { noStoreCache, requireAuth, requireRole } from '../middleware/auth.js';
import { adminLimiter } from '../middleware/rateLimiter.js';

const router = Router();

router.use(requireAuth, noStoreCache, adminLimiter);

// GET /api/admin/users - Admin only
router.get('/users', requireRole('admin'), listUsers);

// PATCH /api/admin/users/:id/role - Admin only
router.patch('/users/:id/role', requireRole('admin'), updateUserRole);

// GET /api/admin/identities - Admin and Verifier
router.get('/identities', requireRole('admin', 'verifier'), listIdentities);

// GET /api/admin/identities/:identityId/expected-commitment - Admin and Verifier
router.get(
  '/identities/:identityId/expected-commitment',
  requireRole('admin', 'verifier'),
  getExpectedCommitment
);

export default router;
