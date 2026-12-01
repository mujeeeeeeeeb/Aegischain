import { Router } from 'express';
import { getDatabaseInfo } from '../config/db.js';

const router = Router();

router.get('/', (req, res) => {
  const dbInfo = getDatabaseInfo();
  res.status(dbInfo.connected ? 200 : 503).json({
    status: dbInfo.connected ? 'ok' : 'degraded',
    database: dbInfo.status,
    isMemory: dbInfo.isMemory,
    timestamp: new Date().toISOString(),
  });
});

export default router;
