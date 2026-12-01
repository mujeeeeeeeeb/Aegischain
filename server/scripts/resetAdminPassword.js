import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';
import { askQuestion } from './seedAdmin.js';

const BCRYPT_ROUNDS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Resets the password of an existing administrator account.
 * Updates ONLY passwordHash; preserves identityId, role, walletAddress, walletLinkedAt, and timestamps.
 */
export async function resetAdminPassword({
  email,
  newPassword,
  confirmPassword,
  input = process.stdin,
  output = process.stdout,
} = {}) {
  // Validate email
  if (!email || typeof email !== 'string' || !email.trim()) {
    throw new Error('Administrator email address is required.');
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.length > 254 || !EMAIL_RE.test(normalizedEmail)) {
    throw new Error('Invalid email address format.');
  }

  // Validate new password (fail fast before database operations)
  if (!newPassword || typeof newPassword !== 'string') {
    throw new Error('New password is required.');
  }
  if (newPassword.length < 12) {
    throw new Error('Password must be at least 12 characters long.');
  }
  if (newPassword.length > 128) {
    throw new Error('Password must not exceed 128 characters.');
  }
  if (confirmPassword !== undefined && confirmPassword !== newPassword) {
    throw new Error('Passwords do not match.');
  }

  // Find user and verify role is admin
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
  if (!user) {
    throw new Error(`Account "${normalizedEmail}" not found.`);
  }

  if (user.role !== 'admin') {
    throw new Error(
      `Account "${normalizedEmail}" is not an administrator (current role: "${user.role}"). Only admin passwords can be reset with this utility.`
    );
  }

  // Hash using exact same rounds (12)
  const passwordHash = await bcrypt.hash(newPassword.slice(0, 128), BCRYPT_ROUNDS);

  // Update ONLY passwordHash
  user.passwordHash = passwordHash;
  await user.save();

  output.write(`Password successfully reset for administrator "${normalizedEmail}".\n`);
  return { success: true, user: user.toProfile() };
}

/**
 * Interactive CLI runner when executed directly
 */
async function runCli() {
  console.log('\n========================================');
  console.log(' AegisChain Administrator Password Reset');
  console.log('========================================\n');

  try {
    console.log('Connecting to database...');
    // Direct connection to configured MONGODB_URI (no in-memory fallback)
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 5000 });
    console.log('Connected to database.\n');

    const email = await askQuestion('Administrator Email: ');
    const newPassword = await askQuestion('New Password (min 12 characters): ', { hidden: true });
    const confirmPassword = await askQuestion('Confirm New Password: ', { hidden: true });

    await resetAdminPassword({ email, newPassword, confirmPassword });
    console.log('You can now log in with your new password at http://localhost:5173/login\n');
  } catch (err) {
    console.error('\nError resetting admin password:', err.message || err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log('Database connection closed.\n');
  }
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*[\\/]/, ''));
if (isDirectRun) {
  runCli();
}
