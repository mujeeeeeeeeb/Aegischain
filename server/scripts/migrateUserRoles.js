import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';

/**
 * Migrates existing MongoDB user documents without a valid role to 'user'.
 * Safe and idempotent: can be executed repeatedly without modifying already-migrated accounts.
 */
export async function migrateUserRoles() {
  const query = {
    $or: [{ role: { $exists: false } }, { role: null }, { role: '' }, { role: { $nin: ['admin', 'verifier', 'user'] } }],
  };

  const result = await User.updateMany(query, { $set: { role: 'user' } });
  return {
    matchedCount: result.matchedCount,
    modifiedCount: result.modifiedCount,
  };
}

// Run as standalone CLI script if invoked directly
const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*[\\/]/, ''));
if (isDirectRun) {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(env.mongoUri);
    console.log('Running role migration for existing users...');
    const stats = await migrateUserRoles();
    console.log(`Migration complete. Matched: ${stats.matchedCount}, Modified: ${stats.modifiedCount}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
}
