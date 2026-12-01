import mongoose from 'mongoose';
import { env } from './env.js';

let mongodInstance = null;
let isInMemory = false;

/**
 * Sanitizes a MongoDB connection string to prevent leaking credentials in logs.
 * e.g., mongodb+srv://user:pass@cluster.mongodb.net -> mongodb+srv://***:***@cluster.mongodb.net
 */
export function sanitizeMongoUri(uri) {
  if (typeof uri !== 'string') return '';
  return uri.replace(/(mongodb(?:\+srv)?:\/\/)([^:@]+):([^@]+)@/i, '$1***:***@');
}

export function getDatabaseInfo() {
  const isConnected = mongoose.connection.readyState === 1;
  return {
    connected: isConnected,
    isMemory: isInMemory,
    status: isConnected ? (isInMemory ? 'memory' : 'connected') : 'disconnected',
  };
}

export function getMongooseConnectOptions(isProduction = env.isProduction) {
  return {
    serverSelectionTimeoutMS: 2500,
    ...(isProduction ? { tls: true } : {}),
  };
}

export async function connectDB() {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);
  const sanitizedUri = sanitizeMongoUri(env.mongoUri);

  try {
    // 2.5s timeout for fast failover/reporting when unreachable; enforce TLS in production
    await mongoose.connect(env.mongoUri, getMongooseConnectOptions());
    isInMemory = false;
    console.log(`MongoDB connected: ${sanitizedUri}`);
  } catch (err) {
    console.error(`Could not connect to external MongoDB at ${sanitizedUri}: ${err.message}`);

    // In production: NEVER fallback to in-memory DB
    if (env.isProduction) {
      console.error('CRITICAL: In-memory database fallback is strictly disabled in production.');
      throw new Error(`Production database connection failed: ${err.message}`);
    }

    // In development / non-production: only fallback if explicitly permitted
    if (!env.allowMemoryDb) {
      console.error(
        'In-memory database fallback is disabled by default. Set ALLOW_MEMORY_DB=true in your environment to permit ephemeral development storage.'
      );
      throw new Error(`Database connection failed: ${err.message}`);
    }

    console.warn('ALLOW_MEMORY_DB=true is set: starting ephemeral in-memory MongoDB instance for development...');

    try {
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mongodInstance = await MongoMemoryServer.create();
      const memoryUri = mongodInstance.getUri();
      await mongoose.connect(memoryUri);
      isInMemory = true;
      console.warn(`[WARNING] Connected to EPHEMERAL in-memory MongoDB: ${memoryUri}`);
      console.warn('[WARNING] All data will be lost when the server restarts.');
    } catch (memErr) {
      console.error('Failed to start in-memory MongoDB instance:', memErr.message);
      throw err;
    }
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
  isInMemory = false;
  if (mongodInstance) {
    await mongodInstance.stop();
    mongodInstance = null;
  }
}
