import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import adminRoutes from './routes/adminRoutes.js';
import authRoutes from './routes/authRoutes.js';
import { createDocumentRouter } from './routes/documentRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import walletRoutes from './routes/walletRoutes.js';

export function createApp({ extraRoutes, documentDeps } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet()); // HTTP security headers
  app.use(cors({ origin: env.clientOrigin }));
  app.use(express.json({ limit: '10kb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/documents', createDocumentRouter(documentDeps));

  if (extraRoutes) {
    extraRoutes(app);
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
