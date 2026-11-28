import mongoose from 'mongoose';
import { env } from './env.js';

let mongodInstance = null;

export async function connectDB() {
  mongoose.set('strictQuery', true);

  try {
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 2500 });
    console.log(`MongoDB connected: ${env.mongoUri}`);
  } catch (err) {
    console.warn(`Could not connect to external MongoDB at ${env.mongoUri} (${err.message}).`);
    console.log('Starting in-memory MongoDB instance for development...');

    try {
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mongodInstance = await MongoMemoryServer.create();
      const memoryUri = mongodInstance.getUri();
      await mongoose.connect(memoryUri);
      console.log(`In-memory MongoDB connected: ${memoryUri}`);
    } catch (memErr) {
      console.error('Failed to start in-memory MongoDB:', memErr.message);
      throw err;
    }
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
  if (mongodInstance) {
    await mongodInstance.stop();
  }
}

