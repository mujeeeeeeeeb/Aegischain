import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, test } from 'node:test';
import { ethers } from 'ethers';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { createApp } = await import('../app.js');
const { computeCommitment } = await import('../controllers/walletController.js');
const { default: User } = await import('../models/User.js');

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

async function registerAndLogin(name, email, role = 'user') {
  const password = 'StrongPassword123!';
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  });
  assert.equal(reg.status, 201);

  if (role !== 'user') {
    await User.updateOne({ email }, { $set: { role } });
  }

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(login.status, 200);
  return { token: login.data.token, user: login.data.user };
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.syncIndexes();

  const app = createApp();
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

test('1. Same DID generates different valid bytes32 commitments with different 32-byte salts', () => {
  const did = `did:aegischain:${crypto.randomUUID()}`;
  const salt1 = '0x' + crypto.randomBytes(32).toString('hex');
  const salt2 = '0x' + crypto.randomBytes(32).toString('hex');

  const legacy = computeCommitment(did, null);
  const c1 = computeCommitment(did, salt1);
  const c2 = computeCommitment(did, salt2);

  assert.equal(ethers.isHexString(legacy, 32), true);
  assert.equal(ethers.isHexString(c1, 32), true);
  assert.equal(ethers.isHexString(c2, 32), true);
  assert.notEqual(c1, ethers.ZeroHash);
  assert.notEqual(c2, ethers.ZeroHash);
  assert.notEqual(c1, legacy);
  assert.notEqual(c1, c2);

  // Deterministic given the same DID and salt
  assert.equal(computeCommitment(did, salt1), c1);
});

test('2. Salt persistence, retrieval, and isolation from public/admin directory responses', async () => {
  const alice = await registerAndLogin('Alice Rotation', 'alice-rot@example.com', 'user');
  const admin = await registerAndLogin('Admin Rotation', 'admin-rot@example.com', 'admin');
  const verifier = await registerAndLogin('Verifier Rotation', 'verifier-rot@example.com', 'verifier');

  // Initially null
  const initialSalt = await api('/api/wallet/commitment-salt', { token: alice.token });
  assert.equal(initialSalt.status, 200);
  assert.equal(initialSalt.data.salt, null);

  // Persist a 32-byte random salt
  const salt = '0x' + crypto.randomBytes(32).toString('hex');
  const saveRes = await api('/api/wallet/commitment-salt', {
    method: 'PUT',
    token: alice.token,
    body: { salt },
  });
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.data.salt, salt.toLowerCase());
  assert.ok(saveRes.data.commitmentRotatedAt);

  // Survives fresh retrieval
  const getRes = await api('/api/wallet/commitment-salt', { token: alice.token });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.data.salt, salt.toLowerCase());

  // Never exposed in /api/auth/me, /api/admin/users, or /api/admin/identities
  const meRes = await api('/api/auth/me', { token: alice.token });
  assert.equal(meRes.data.user.commitmentSalt, undefined);

  const usersRes = await api('/api/admin/users', { token: admin.token });
  for (const u of usersRes.data.users) {
    assert.equal(u.commitmentSalt, undefined);
  }

  const dirRes = await api('/api/admin/identities', { token: verifier.token });
  for (const idItem of dirRes.data.identities) {
    assert.equal(idItem.commitmentSalt, undefined);
  }

  // Verifier can obtain expected commitment without seeing raw salt
  const expectedRes = await api(
    `/api/admin/identities/${encodeURIComponent(alice.user.identityId)}/expected-commitment`,
    { token: verifier.token }
  );
  assert.equal(expectedRes.status, 200);
  assert.equal(expectedRes.data.expectedCommitment, computeCommitment(alice.user.identityId, salt));
  assert.equal(expectedRes.data.isRandomized, true);
  assert.equal(expectedRes.data.salt, undefined);
  assert.equal(expectedRes.data.commitmentSalt, undefined);
});

test('3. Unauthorized users cannot access salt or expected-commitment endpoints, and invalid salts are rejected', async () => {
  const bob = await registerAndLogin('Bob Rotation', 'bob-rot@example.com', 'user');

  // Unauthenticated access rejected
  const unauthGet = await api('/api/wallet/commitment-salt');
  assert.equal(unauthGet.status, 401);

  const unauthPut = await api('/api/wallet/commitment-salt', {
    method: 'PUT',
    body: { salt: '0x' + crypto.randomBytes(32).toString('hex') },
  });
  assert.equal(unauthPut.status, 401);

  // Regular user cannot query another user's expected commitment via verifier endpoint
  const forbiddenExpected = await api(
    `/api/admin/identities/${encodeURIComponent(bob.user.identityId)}/expected-commitment`,
    { token: bob.token }
  );
  assert.equal(forbiddenExpected.status, 403);

  // Zero salt and malformed salt rejected
  const zeroSalt = await api('/api/wallet/commitment-salt', {
    method: 'PUT',
    token: bob.token,
    body: { salt: ethers.ZeroHash },
  });
  assert.equal(zeroSalt.status, 400);

  const shortSalt = await api('/api/wallet/commitment-salt', {
    method: 'PUT',
    token: bob.token,
    body: { salt: '0x1234' },
  });
  assert.equal(shortSalt.status, 400);
});
