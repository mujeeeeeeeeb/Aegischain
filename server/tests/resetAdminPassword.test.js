import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { default: User } = await import('../models/User.js');
const { resetAdminPassword } = await import('../scripts/resetAdminPassword.js');

let mongod;

class TestOutput {
  constructor() {
    this.logs = '';
  }
  write(chunk) {
    this.logs += String(chunk);
  }
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.syncIndexes();
});

after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('1. Rejects invalid email formats and empty inputs', async () => {
  const output = new TestOutput();
  await assert.rejects(
    resetAdminPassword({ email: '', newPassword: 'NewPassword123!', output }),
    /Administrator email address is required/
  );

  await assert.rejects(
    resetAdminPassword({ email: 'not-an-email', newPassword: 'NewPassword123!', output }),
    /Invalid email address format/
  );
});

test('2. Rejects passwords shorter than 12 characters and mismatched confirmations', async () => {
  const output = new TestOutput();
  await assert.rejects(
    resetAdminPassword({
      email: 'admin@example.com',
      newPassword: 'short',
      confirmPassword: 'short',
      output,
    }),
    /Password must be at least 12 characters long/
  );

  await assert.rejects(
    resetAdminPassword({
      email: 'admin@example.com',
      newPassword: 'LongValidPassword123!',
      confirmPassword: 'DifferentPassword123!',
      output,
    }),
    /Passwords do not match/
  );
});

test('3. Rejects non-existent accounts', async () => {
  const output = new TestOutput();
  await assert.rejects(
    resetAdminPassword({
      email: 'nonexistent@example.com',
      newPassword: 'ValidNewPassword123!',
      confirmPassword: 'ValidNewPassword123!',
      output,
    }),
    /Account "nonexistent@example.com" not found/
  );
});

test('4. Rejects accounts that do not have the admin role', async () => {
  const output = new TestOutput();
  const userPasswordHash = await bcrypt.hash('StandardUserPassword123!', 12);
  await User.create({
    identityId: 'did:aegischain:standard-user-reset-test',
    name: 'Standard User',
    email: 'user@example.com',
    passwordHash: userPasswordHash,
    role: 'user',
  });

  await assert.rejects(
    resetAdminPassword({
      email: 'user@example.com',
      newPassword: 'NewPassword12345!',
      confirmPassword: 'NewPassword12345!',
      output,
    }),
    /Account "user@example.com" is not an administrator/
  );
});

test('5. Successfully resets admin password and updates ONLY passwordHash', async () => {
  const output = new TestOutput();
  const oldPassword = 'OldAdminPassword123!';
  const newPassword = 'BrandNewAdminPassword456!';
  const oldPasswordHash = await bcrypt.hash(oldPassword, 12);
  const walletLinkedAtDate = new Date('2026-11-20T10:00:00.000Z');

  const adminUser = await User.create({
    identityId: 'did:aegischain:admin-reset-target-uuid',
    name: 'Target Admin',
    email: 'targetadmin@example.com',
    passwordHash: oldPasswordHash,
    role: 'admin',
    walletAddress: '0x1234567890123456789012345678901234567890',
    walletLinkedAt: walletLinkedAtDate,
  });

  // Verify old password works before reset
  assert.equal(await bcrypt.compare(oldPassword, adminUser.passwordHash), true);

  // Execute reset
  const result = await resetAdminPassword({
    email: 'targetadmin@example.com',
    newPassword,
    confirmPassword: newPassword,
    output,
  });

  assert.equal(result.success, true);
  assert.equal(result.user.email, 'targetadmin@example.com');
  assert.equal(result.user.role, 'admin');

  // Fetch updated document directly from MongoDB
  const updatedUser = await User.findById(adminUser._id).select('+passwordHash');

  // Verify passwordHash changed and matches new password
  assert.notEqual(updatedUser.passwordHash, oldPasswordHash);
  assert.equal(await bcrypt.compare(newPassword, updatedUser.passwordHash), true);
  assert.equal(await bcrypt.compare(oldPassword, updatedUser.passwordHash), false);

  // CRITICAL: Verify all other fields are strictly preserved
  assert.equal(updatedUser.identityId, 'did:aegischain:admin-reset-target-uuid');
  assert.equal(updatedUser.name, 'Target Admin');
  assert.equal(updatedUser.email, 'targetadmin@example.com');
  assert.equal(updatedUser.role, 'admin');
  assert.equal(updatedUser.walletAddress, '0x1234567890123456789012345678901234567890');
  assert.equal(updatedUser.walletLinkedAt.toISOString(), walletLinkedAtDate.toISOString());

  // Verify passwords or hashes were never printed
  assert.equal(output.logs.includes(newPassword), false);
  assert.equal(output.logs.includes(updatedUser.passwordHash), false);
});
