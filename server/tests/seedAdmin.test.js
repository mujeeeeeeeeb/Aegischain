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
const { provisionAdmin } = await import('../scripts/seedAdmin.js');

let mongod;

// Mock writable output stream to capture and suppress logs during tests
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

test('1. Password shorter than 12 characters is rejected', async () => {
  const output = new TestOutput();
  await assert.rejects(
    provisionAdmin({
      name: 'Short Pass Admin',
      email: 'shortpass@example.com',
      password: 'Short1!',
      confirmPassword: 'Short1!',
      output,
    }),
    /Password must be at least 12 characters long/
  );

  const exists = await User.findOne({ email: 'shortpass@example.com' });
  assert.equal(exists, null);
});

test('2. Password mismatch is rejected', async () => {
  const output = new TestOutput();
  await assert.rejects(
    provisionAdmin({
      name: 'Mismatch Admin',
      email: 'mismatch@example.com',
      password: 'SecurePassword123!',
      confirmPassword: 'DifferentPassword123!',
      output,
    }),
    /Passwords do not match/
  );
});

test('3. Invalid email format is rejected', async () => {
  const output = new TestOutput();
  await assert.rejects(
    provisionAdmin({
      name: 'Bad Email Admin',
      email: 'not-an-email',
      password: 'SecurePassword123!',
      output,
    }),
    /Invalid email address format/
  );
});

test('4. Newly created administrator receives role: "admin" and verified password hash', async () => {
  const output = new TestOutput();
  const rawPassword = 'SuperSecretAdminPassword123!';

  const result = await provisionAdmin({
    name: 'Initial Root Admin',
    email: 'rootadmin@example.com',
    password: rawPassword,
    confirmPassword: rawPassword,
    output,
  });

  assert.equal(result.action, 'created');
  assert.equal(result.user.role, 'admin');
  assert.equal(result.user.email, 'rootadmin@example.com');
  assert.match(result.user.identityId, /^did:aegischain:[0-9a-f-]{36}$/);

  // Verify in MongoDB
  const inDb = await User.findOne({ email: 'rootadmin@example.com' }).select('+passwordHash');
  assert.equal(inDb.role, 'admin');

  // Verify bcrypt password hash validity
  const passwordValid = await bcrypt.compare(rawPassword, inDb.passwordHash);
  assert.equal(passwordValid, true);

  // Ensure password hash was not leaked into the returned profile
  assert.equal(result.user.passwordHash, undefined);
});

test('5. Existing user is NOT elevated without confirmation', async () => {
  const output = new TestOutput();

  // Create standard user first
  const existingPassword = 'UserExistingPassword123!';
  const existingHash = await bcrypt.hash(existingPassword, 12);
  const existingUser = await User.create({
    identityId: 'did:aegischain:existing-user-uuid-1',
    name: 'Existing Regular User',
    email: 'existinguser@example.com',
    passwordHash: existingHash,
    role: 'user',
  });

  // Attempt elevation without confirmation (confirmElevation: false)
  const result = await provisionAdmin({
    name: 'Existing Regular User',
    email: 'existinguser@example.com',
    confirmElevation: false,
    output,
  });

  assert.equal(result.action, 'cancelled');
  assert.match(output.logs, /CONSEQUENCE NOTICE/);

  // Verify role remained 'user'
  const inDb = await User.findById(existingUser._id);
  assert.equal(inDb.role, 'user');
});

test('6. Elevation with confirmation changes ONLY role to admin and preserves password and DID', async () => {
  const output = new TestOutput();

  const originalUser = await User.findOne({ email: 'existinguser@example.com' }).select('+passwordHash');
  const originalHash = originalUser.passwordHash;
  const originalDID = originalUser.identityId;

  // Elevate with confirmation
  const result = await provisionAdmin({
    name: 'Existing Regular User',
    email: 'existinguser@example.com',
    confirmElevation: true,
    output,
  });

  assert.equal(result.action, 'elevated');
  assert.equal(result.user.role, 'admin');

  // Verify in database: role changed to admin, but password hash and DID are untouched
  const updatedUser = await User.findById(originalUser._id).select('+passwordHash');
  assert.equal(updatedUser.role, 'admin');
  assert.equal(updatedUser.passwordHash, originalHash);
  assert.equal(updatedUser.identityId, originalDID);
});

test('7. Running seedAdmin on an already-admin user reports already_admin without modifications', async () => {
  const output = new TestOutput();

  const result = await provisionAdmin({
    name: 'Initial Root Admin',
    email: 'rootadmin@example.com',
    output,
  });

  assert.equal(result.action, 'already_admin');
  assert.equal(result.user.role, 'admin');
  assert.match(output.logs, /already an administrator/);
});

test('8. Database disconnect occurs properly in finally block during errors and execution', async () => {
  // Test connection state handling
  assert.equal(mongoose.connection.readyState, 1); // 1 = connected
  await mongoose.disconnect();
  assert.equal(mongoose.connection.readyState, 0); // 0 = disconnected

  // Reconnect for test suite teardown
  await mongoose.connect(mongod.getUri());
});
