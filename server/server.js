import { env } from './config/env.js'; // must be first: validates environment
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { connectDB } from './config/db.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import authRoutes from './routes/authRoutes.js';
import healthRoutes from './routes/healthRoutes.js';

const app = express();

app.disable('x-powered-by');
app.use(helmet()); // HTTP security headers
app.use(cors({ origin: env.clientOrigin }));
app.use(express.json({ limit: '10kb' }));

app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);

app.use(notFound);
app.use(errorHandler);

try {
  await connectDB();
  app.listen(env.port, () => console.log(`AegisChain API listening on http://localhost:${env.port}`));
} catch (err) {
  console.error('Could not connect to MongoDB. Is mongod running?', err.message);
  process.exit(1);
}
