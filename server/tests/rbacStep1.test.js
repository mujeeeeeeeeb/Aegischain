import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { createApp } = await import('../app.js');
const { requireAuth, requireRole } = await import('../middleware/auth.js');
const { default: User } = await import('../models/User.js');
const { migrateUserRoles } = await import('../scripts/migrateUserRoles.js');

let mongod;
let server;
let baseUrl;

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function loginUser(email, password) {
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200);
  return res.data.token;
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.syncIndexes();

  const app = createApp({
    extraRoutes: (router) => {
      // Test endpoints specifically for testing requireRole authorization middleware
      router.get('/test/admin-only', requireAuth, requireRole('admin'), (req, res) => {
        res.json({ ok: true, role: req.user.role });
      });

      router.get('/test/verifier-only', requireAuth, requireRole('verifier'), (req, res) => {
        res.json({ ok: true, role: req.user.role });
      });

      router.get('/test/admin-or-verifier', requireAuth, requireRole('admin', 'verifier'), (req, res) => {
        res.json({ ok: true, role: req.user.role });
      });
    },
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('1. New registration always receives "user" role', async () => {
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Standard User',
      email: 'standard@example.com',
      password: 'StrongPassword123!',
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'user');

  const inDb = await User.findOne({ email: 'standard@example.com' });
  assert.equal(inDb.role, 'user');

  // Verify toProfile() exposes role
  const profile = inDb.toProfile();
  assert.equal(profile.role, 'user');
});

test('2. Sending role: "admin" during registration does NOT grant admin access', async () => {
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Attacker Attempting Admin',
      email: 'hacker@example.com',
      password: 'StrongPassword123!',
      role: 'admin', // Malicious attempt to elevate privileges
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'user');

  const inDb = await User.findOne({ email: 'hacker@example.com' });
  assert.equal(inDb.role, 'user');

  const token = await loginUser('hacker@example.com', 'StrongPassword123!');
  const adminAccess = await api('/test/admin-only', { token });
  assert.equal(adminAccess.status, 403);
  assert.equal(adminAccess.data.error.code, 'FORBIDDEN');
});

test('3. Existing users without a role receive "user" after migration', async () => {
  // Insert legacy user directly into MongoDB without role
  await User.collection.insertOne({
    identityId: 'did:aegischain:legacy-user-uuid',
    name: 'Legacy User',
    email: 'legacy@example.com',
    passwordHash: '$2a$12$DummyHashForTestingLegacyUserAccount000000000000000000000',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const legacyBefore = await User.collection.findOne({ email: 'legacy@example.com' });
  assert.equal(legacyBefore.role, undefined);

  // Run migration
  const stats = await migrateUserRoles();
  assert.ok(stats.matchedCount >= 1);
  assert.ok(stats.modifiedCount >= 1);

  const legacyAfter = await User.findOne({ email: 'legacy@example.com' });
  assert.equal(legacyAfter.role, 'user');
  assert.equal(legacyAfter.toProfile().role, 'user');
});

test('4. Admin authorization succeeds for an admin user', async () => {
  // Create an admin directly in the database
  await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'System Admin',
      email: 'admin@example.com',
      password: 'StrongPassword123!',
    },
  });
  await User.updateOne({ email: 'admin@example.com' }, { $set: { role: 'admin' } });

  const adminToken = await loginUser('admin@example.com', 'StrongPassword123!');

  const res = await api('/test/admin-only', { token: adminToken });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.role, 'admin');

  // Admin also satisfies multi-role requirement
  const multiRes = await api('/test/admin-or-verifier', { token: adminToken });
  assert.equal(multiRes.status, 200);
  assert.equal(multiRes.data.ok, true);
});

test('5. Verifier and user accounts receive 403 when accessing admin-only middleware', async () => {
  // Create verifier
  await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Auditor Verifier',
      email: 'verifier@example.com',
      password: 'StrongPassword123!',
    },
  });
  await User.updateOne({ email: 'verifier@example.com' }, { $set: { role: 'verifier' } });

  const verifierToken = await loginUser('verifier@example.com', 'StrongPassword123!');
  const userToken = await loginUser('standard@example.com', 'StrongPassword123!');

  // Verifier accessing admin-only -> 403
  const vRes = await api('/test/admin-only', { token: verifierToken });
  assert.equal(vRes.status, 403);
  assert.equal(vRes.data.error.code, 'FORBIDDEN');

  // User accessing admin-only -> 403
  const uRes = await api('/test/admin-only', { token: userToken });
  assert.equal(uRes.status, 403);
  assert.equal(uRes.data.error.code, 'FORBIDDEN');

  // Verifier accessing verifier endpoint -> 200
  const vAllowed = await api('/test/verifier-only', { token: verifierToken });
  assert.equal(vAllowed.status, 200);
  assert.equal(vAllowed.data.role, 'verifier');

  // User accessing verifier endpoint -> 403
  const uBlocked = await api('/test/verifier-only', { token: userToken });
  assert.equal(uBlocked.status, 403);

  // Unauthenticated request receives 401
  const unauthRes = await api('/test/admin-only');
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.data.error.code, 'MISSING_TOKEN');
});

test('6. Dynamic role change in MongoDB updates authorization immediately', async () => {
  await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Dynamic User',
      email: 'dynamic@example.com',
      password: 'StrongPassword123!',
    },
  });

  const dynamicToken = await loginUser('dynamic@example.com', 'StrongPassword123!');

  // Initially user -> 403
  const initialRes = await api('/test/admin-only', { token: dynamicToken });
  assert.equal(initialRes.status, 403);

  // Elevate to admin in database
  await User.updateOne({ email: 'dynamic@example.com' }, { $set: { role: 'admin' } });

  // With the SAME token, next request succeeds because MongoDB is the authority
  const elevatedRes = await api('/test/admin-only', { token: dynamicToken });
  assert.equal(elevatedRes.status, 200);
  assert.equal(elevatedRes.data.role, 'admin');
});
