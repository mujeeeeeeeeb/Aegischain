import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ethers } from 'ethers';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Set required env vars before importing app/env.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { createApp } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: WalletChallenge } = await import('../models/WalletChallenge.js');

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

async function createAndLoginUser(name, email) {
  const password = 'StrongPassword123!';
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  });
  assert.equal(reg.status, 201);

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
  await WalletChallenge.syncIndexes();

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

test('1. Unauthenticated requests to wallet endpoints are rejected', async () => {
  const wallet = ethers.Wallet.createRandom();
  const cRes = await api('/api/wallet/challenge', {
    method: 'POST',
    body: { walletAddress: wallet.address },
  });
  assert.equal(cRes.status, 401);
  assert.equal(cRes.data.error.code, 'MISSING_TOKEN');

  const vRes = await api('/api/wallet/verify', {
    method: 'POST',
    body: { challengeId: new mongoose.Types.ObjectId().toString(), signature: '0x1234' },
  });
  assert.equal(vRes.status, 401);
  assert.equal(vRes.data.error.code, 'MISSING_TOKEN');
});

test('2. Invalid Ethereum address is rejected', async () => {
  const { token } = await createAndLoginUser('Invalid Addr User', 'invalid-addr@example.com');
  const res = await api('/api/wallet/challenge', {
    method: 'POST',
    token,
    body: { walletAddress: 'not-an-address' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'VALIDATION_ERROR');
});

test('3. Invalid signature is rejected without consuming the challenge, then valid signature succeeds with checksummed storage', async () => {
  const { token, user } = await createAndLoginUser('Alice', 'alice@example.com');
  const aliceWallet = ethers.Wallet.createRandom();
  const wrongWallet = ethers.Wallet.createRandom();

  // Pass lowercase address to verify checksum normalization.
  const cRes = await api('/api/wallet/challenge', {
    method: 'POST',
    token,
    body: { walletAddress: aliceWallet.address.toLowerCase() },
  });
  assert.equal(cRes.status, 201);
  assert.equal(cRes.data.walletAddress, aliceWallet.address);
  assert.match(cRes.data.message, /Domain: localhost:5173/);
  assert.match(cRes.data.message, new RegExp(`AegisChain DID: ${user.identityId}`));
  assert.match(cRes.data.message, new RegExp(`Wallet Address: ${aliceWallet.address}`));
  assert.match(cRes.data.message, /Nonce: [0-9a-f]{64}/);
  assert.match(cRes.data.message, /Issued At: /);
  assert.match(cRes.data.message, /Expires At: /);

  // Wrong wallet signs the challenge -> rejected, challenge remains unconsumed.
  const badSig = await wrongWallet.signMessage(cRes.data.message);
  const badVerify = await api('/api/wallet/verify', {
    method: 'POST',
    token,
    body: { challengeId: cRes.data.challengeId, signature: badSig },
  });
  assert.equal(badVerify.status, 401);
  assert.equal(badVerify.data.error.code, 'INVALID_SIGNATURE');

  const unconsumed = await WalletChallenge.findById(cRes.data.challengeId);
  assert.equal(unconsumed.usedAt, null);

  // Legitimate wallet signs the same challenge -> succeeds.
  const goodSig = await aliceWallet.signMessage(cRes.data.message);
  const goodVerify = await api('/api/wallet/verify', {
    method: 'POST',
    token,
    body: { challengeId: cRes.data.challengeId, signature: goodSig },
  });
  assert.equal(goodVerify.status, 200);
  assert.equal(goodVerify.data.user.walletAddress, aliceWallet.address);
  assert.ok(goodVerify.data.user.walletLinkedAt);

  // /api/auth/me reflects the linked checksummed wallet.
  const meRes = await api('/api/auth/me', { token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.user.walletAddress, aliceWallet.address);
});

test('4. Replay and second-wallet linking on same account are rejected', async () => {
  const { token } = await createAndLoginUser('Bob', 'bob@example.com');
  const bobWallet = ethers.Wallet.createRandom();
  const secondWallet = ethers.Wallet.createRandom();

  const cRes = await api('/api/wallet/challenge', {
    method: 'POST',
    token,
    body: { walletAddress: bobWallet.address },
  });
  const sig = await bobWallet.signMessage(cRes.data.message);

  // Concurrent verification requests: exactly one succeeds, the other is rejected.
  const [r1, r2] = await Promise.all([
    api('/api/wallet/verify', { method: 'POST', token, body: { challengeId: cRes.data.challengeId, signature: sig } }),
    api('/api/wallet/verify', { method: 'POST', token, body: { challengeId: cRes.data.challengeId, signature: sig } }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  // Requesting a new challenge for a second wallet on the already-linked account is rejected.
  const c2 = await api('/api/wallet/challenge', {
    method: 'POST',
    token,
    body: { walletAddress: secondWallet.address },
  });
  assert.equal(c2.status, 409);
  assert.equal(c2.data.error.code, 'ACCOUNT_ALREADY_LINKED');
});

test('5. Expired challenge is rejected', async () => {
  const { token } = await createAndLoginUser('Charlie', 'charlie@example.com');
  const wallet = ethers.Wallet.createRandom();

  const cRes = await api('/api/wallet/challenge', {
    method: 'POST',
    token,
    body: { walletAddress: wallet.address },
  });
  assert.equal(cRes.status, 201);

  // Force expiry in DB.
  await WalletChallenge.findByIdAndUpdate(cRes.data.challengeId, {
    expiresAt: new Date(Date.now() - 1000),
  });

  const sig = await wallet.signMessage(cRes.data.message);
  const vRes = await api('/api/wallet/verify', {
    method: 'POST',
    token,
    body: { challengeId: cRes.data.challengeId, signature: sig },
  });
  assert.equal(vRes.status, 400);
  assert.equal(vRes.data.error.code, 'CHALLENGE_EXPIRED');
});

test('6. Cross-user challenge verification and duplicate wallet linking are rejected', async () => {
  const userA = await createAndLoginUser('Dave', 'dave@example.com');
  const userB = await createAndLoginUser('Eve', 'eve@example.com');
  const sharedWallet = ethers.Wallet.createRandom();

  // Dave creates a challenge.
  const cRes = await api('/api/wallet/challenge', {
    method: 'POST',
    token: userA.token,
    body: { walletAddress: sharedWallet.address },
  });
  assert.equal(cRes.status, 201);
  const sig = await sharedWallet.signMessage(cRes.data.message);

  // Eve cannot verify Dave's challenge.
  const crossVerify = await api('/api/wallet/verify', {
    method: 'POST',
    token: userB.token,
    body: { challengeId: cRes.data.challengeId, signature: sig },
  });
  assert.equal(crossVerify.status, 404);
  assert.equal(crossVerify.data.error.code, 'CHALLENGE_NOT_FOUND');

  // Dave verifies and links sharedWallet.
  const daveVerify = await api('/api/wallet/verify', {
    method: 'POST',
    token: userA.token,
    body: { challengeId: cRes.data.challengeId, signature: sig },
  });
  assert.equal(daveVerify.status, 200);

  // Eve tries to request a challenge for sharedWallet -> rejected with WALLET_ALREADY_LINKED.
  const eveChallenge = await api('/api/wallet/challenge', {
    method: 'POST',
    token: userB.token,
    body: { walletAddress: sharedWallet.address },
  });
  assert.equal(eveChallenge.status, 409);
  assert.equal(eveChallenge.data.error.code, 'WALLET_ALREADY_LINKED');

  // Also verify database-level unique index rejects direct duplicate insert.
  await assert.rejects(
    User.create({
      identityId: 'did:aegischain:dup-test',
      name: 'Dup',
      email: 'dup@example.com',
      passwordHash: 'hash',
      walletAddress: sharedWallet.address,
    }),
    (err) => err.code === 11000
  );
});
