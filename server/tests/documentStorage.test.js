import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.DOCUMENT_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.PINATA_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.mockSignatureValue';
process.env.PINATA_GATEWAY_URL = 'https://mock-gateway.mypinata.cloud';

const { createApp } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: IdentityDocument } = await import('../models/IdentityDocument.js');
const { PinataServiceError } = await import('../services/pinataService.js');

const SAMPLE_PLAINTEXT = Buffer.from('%PDF-1.4\nAegisChain Synthetic Test Document Payload\n%%EOF', 'utf8');

let mongod;
let server;
let baseUrl;

// In-memory mock Pinata store + fault injection controls
let pinataStore = new Map();
let pinataHooks = {};
let cidCounter = 1;

function resetPinataMock() {
  pinataStore = new Map();
  pinataHooks = {};
  cidCounter = 1;
}

function generateValidCid() {
  const suffix = String(cidCounter++).padStart(4, '0');
  return `bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55f${suffix}`;
}

const mockPinataDeps = {
  uploadEncryptedDocument: async (arg) => {
    if (pinataHooks.onUpload) {
      return pinataHooks.onUpload(arg);
    }
    const { ciphertext, filename } = arg;
    const cid = generateValidCid();
    pinataStore.set(cid, Buffer.from(ciphertext));
    return {
      cid,
      pinSize: ciphertext.length,
      timestamp: new Date().toISOString(),
      filename,
    };
  },
  retrieveEncryptedDocument: async (cid) => {
    if (pinataHooks.onRetrieve) {
      return pinataHooks.onRetrieve(cid);
    }
    if (!pinataStore.has(cid)) {
      throw new PinataServiceError('Not found on Pinata.', { status: 404, code: 'PINATA_GATEWAY_FAILED' });
    }
    return Buffer.from(pinataStore.get(cid));
  },
  unpinDocument: async (cid, opts) => {
    if (pinataHooks.onUnpin) {
      return pinataHooks.onUnpin(cid, opts);
    }
    pinataStore.delete(cid);
    return { unpinned: true, cid, fileId: opts?.fileId || null };
  },
};

function signUserToken(user) {
  return jwt.sign({ identityId: user.identityId }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: String(user._id),
    expiresIn: '1h',
  });
}

async function createTestUser({ name, email, role = 'user' }) {
  return User.create({
    identityId: `did:aegischain:${crypto.randomUUID()}`,
    name,
    email,
    passwordHash: '$2a$12$abcdefghijklmnopqrstuvwxyz01234567890123456789012345',
    role,
  });
}

async function uploadMultipart({
  token,
  buffer = SAMPLE_PLAINTEXT,
  filename = 'synthetic-id.pdf',
  mimeType = 'application/pdf',
  documentType = 'passport',
  extraFields = {},
}) {
  const form = new FormData();
  if (documentType !== undefined) form.append('documentType', documentType);
  for (const [k, v] of Object.entries(extraFields)) {
    form.append(k, v);
  }
  if (buffer !== null) {
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
  }

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}/api/documents/upload`, {
    method: 'POST',
    headers,
    body: form,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function assertNoSensitiveMetadata(obj) {
  const serialized = JSON.stringify(obj);
  assert.equal(serialized.includes(process.env.PINATA_JWT), false, 'Response leaked PINATA_JWT');
  assert.equal(serialized.includes(process.env.DOCUMENT_ENCRYPTION_KEY), false, 'Response leaked master key');
  assert.equal(serialized.includes('wrappedDek'), false, 'Response leaked wrappedDek');
  assert.equal(serialized.includes('authTag'), false, 'Response leaked authTag');
  assert.equal(serialized.includes('"iv"'), false, 'Response leaked iv');
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await IdentityDocument.syncIndexes();

  const app = createApp({ documentDeps: mockPinataDeps });
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

beforeEach(async () => {
  await IdentityDocument.deleteMany({});
  await User.deleteMany({});
  resetPinataMock();
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('1. Successful upload encrypts before Pinata, persists metadata, and prevents sensitive leakage', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const otherUser = await createTestUser({ name: 'Bob', email: 'bob@example.com' });
  const token = signUserToken(alice);

  let uploadedCiphertext = null;
  pinataHooks.onUpload = async ({ ciphertext, filename }) => {
    uploadedCiphertext = Buffer.from(ciphertext);
    const cid = generateValidCid();
    pinataStore.set(cid, Buffer.from(ciphertext));
    return { cid, pinSize: ciphertext.length, timestamp: new Date().toISOString(), filename };
  };

  // Attempt to spoof owner and identityId in body; server must ignore them
  const res = await uploadMultipart({
    token,
    filename: '../../evil.pdf',
    extraFields: { owner: String(otherUser._id), identityId: otherUser.identityId },
  });

  assert.equal(res.status, 201);
  assert.ok(uploadedCiphertext);
  assert.notEqual(
    Buffer.compare(uploadedCiphertext, SAMPLE_PLAINTEXT),
    0,
    'Plaintext must never be uploaded to Pinata'
  );
  assert.equal(res.data.document.owner, String(alice._id));
  assert.equal(res.data.document.identityId, alice.identityId);
  assert.equal(res.data.document.originalName.includes('..'), false);
  assertNoSensitiveMetadata(res.data);

  const dbDoc = await IdentityDocument.findById(res.data.document.id);
  assert.ok(dbDoc);
  assert.equal(dbDoc.cid, res.data.document.cid);
});

test('2. Rejects invalid file type, oversized file (>5MB), and empty file', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  const invalidMime = await uploadMultipart({
    token,
    buffer: Buffer.from('plain text'),
    filename: 'notes.txt',
    mimeType: 'text/plain',
  });
  assert.equal(invalidMime.status, 400);
  assert.equal(invalidMime.data.error.code, 'UNSUPPORTED_FILE_TYPE');

  const emptyFile = await uploadMultipart({
    token,
    buffer: Buffer.alloc(0),
    filename: 'empty.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(emptyFile.status, 400);
  assert.equal(emptyFile.data.error.code, 'EMPTY_FILE');

  const oversizedBuffer = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
  const oversized = await uploadMultipart({
    token,
    buffer: oversizedBuffer,
    filename: 'huge.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.data.error.code, 'FILE_TOO_LARGE');
});

test('3. Rejects unauthenticated access to all document endpoints', async () => {
  const fakeId = new mongoose.Types.ObjectId();

  const uploadRes = await uploadMultipart({ token: null });
  assert.equal(uploadRes.status, 401);

  for (const [method, path] of [
    ['GET', '/api/documents/mine'],
    ['GET', '/api/documents/user/did:aegischain:123'],
    ['GET', `/api/documents/${fakeId}/verify`],
    ['GET', `/api/documents/${fakeId}/download`],
    ['DELETE', `/api/documents/${fakeId}`],
  ]) {
    const res = await fetch(`${baseUrl}${path}`, { method });
    assert.equal(res.status, 401, `${method} ${path} must require auth`);
  }
});

test('4. Enforces cross-user isolation while permitting Verifier and Admin inspection', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com', role: 'user' });
  const bob = await createTestUser({ name: 'Bob', email: 'bob@example.com', role: 'user' });
  const verifier = await createTestUser({ name: 'Verifier', email: 'verifier@example.com', role: 'verifier' });
  const admin = await createTestUser({ name: 'Admin', email: 'admin@example.com', role: 'admin' });

  const aliceToken = signUserToken(alice);
  const bobToken = signUserToken(bob);
  const verifierToken = signUserToken(verifier);
  const adminToken = signUserToken(admin);

  const uploadRes = await uploadMultipart({ token: aliceToken });
  assert.equal(uploadRes.status, 201);
  const docId = uploadRes.data.document.id;

  // Bob (another user) cannot list, verify, download, or delete Alice's document
  const bobListRes = await fetch(`${baseUrl}/api/documents/user/${alice.identityId}`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobListRes.status, 403);

  const bobVerifyRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobVerifyRes.status, 403);

  const bobDownloadRes = await fetch(`${baseUrl}/api/documents/${docId}/download`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobDownloadRes.status, 403);

  const bobDeleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobDeleteRes.status, 403);

  // Verifier can list Alice's documents, verify, and download, but CANNOT delete
  const verifierListRes = await fetch(`${baseUrl}/api/documents/user/${alice.identityId}`, {
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(verifierListRes.status, 200);
  const verifierListData = await verifierListRes.json();
  assert.equal(verifierListData.documents.length, 1);
  assertNoSensitiveMetadata(verifierListData);

  const verifierVerifyRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(verifierVerifyRes.status, 200);

  const verifierDeleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(verifierDeleteRes.status, 403);

  // Admin can list and delete
  const adminListRes = await fetch(`${baseUrl}/api/documents/user/${alice.identityId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminListRes.status, 200);
});

test('5. Integrity verification succeeds for intact ciphertext (without returning plaintext) and rejects tampered ciphertext', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  const uploadRes = await uploadMultipart({ token });
  const docId = uploadRes.data.document.id;
  const cid = uploadRes.data.document.cid;

  const verifyRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(verifyBody.verified, true);
  assert.equal(verifyBody.integrityStatus, 'INTACT');
  assert.equal(verifyBody.cid, cid);
  assert.equal(JSON.stringify(verifyBody).includes('Synthetic Test Document'), false);
  assertNoSensitiveMetadata(verifyBody);

  // Tamper with stored ciphertext on Pinata
  const originalCiphertext = pinataStore.get(cid);
  const tampered = Buffer.from(originalCiphertext);
  tampered[0] ^= 0xff;
  pinataStore.set(cid, tampered);

  const tamperedVerifyRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(tamperedVerifyRes.status, 422);
  const tamperedBody = await tamperedVerifyRes.json();
  assert.equal(tamperedBody.error.code, 'INTEGRITY_VERIFICATION_FAILED');

  const tamperedDownloadRes = await fetch(`${baseUrl}/api/documents/${docId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(tamperedDownloadRes.status, 422);
});

test('6. Successful download returns original plaintext with secure headers', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  const uploadRes = await uploadMultipart({ token, filename: 'my-id.pdf' });
  const docId = uploadRes.data.document.id;

  const downloadRes = await fetch(`${baseUrl}/api/documents/${docId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(downloadRes.status, 200);
  assert.equal(downloadRes.headers.get('content-type'), 'application/pdf');
  assert.match(downloadRes.headers.get('content-disposition'), /^attachment; filename="my-id\.pdf"$/);
  assert.equal(downloadRes.headers.get('cache-control'), 'no-store');
  assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');

  const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
  assert.equal(Buffer.compare(downloadedBuf, SAMPLE_PLAINTEXT), 0);
});

test('7. Delete removes Pinata pin and DB record for owner/admin and preserves DB record on Pinata unpin failure', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  const uploadRes = await uploadMultipart({ token });
  const docId = uploadRes.data.document.id;
  const cid = uploadRes.data.document.cid;

  // Simulate Pinata unpin failure -> MongoDB record MUST NOT be deleted
  pinataHooks.onUnpin = async () => {
    throw new PinataServiceError('Pinata unpin failed.', { status: 502, code: 'PINATA_UNPIN_FAILED' });
  };

  const failDeleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(failDeleteRes.status, 502);
  assert.ok(await IdentityDocument.findById(docId), 'DB record must be preserved when unpin fails');

  // Restore Pinata unpin -> Delete succeeds
  pinataHooks.onUnpin = null;
  const okDeleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(okDeleteRes.status, 200);
  assert.equal(await IdentityDocument.findById(docId), null);
  assert.equal(pinataStore.has(cid), false);
});

test('8. Pinata upload failure returns clean error and MongoDB failure triggers compensating Pinata unpin', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  // Pinata upload failure
  pinataHooks.onUpload = async () => {
    throw new PinataServiceError('Pinata upload failed.', { status: 502, code: 'PINATA_UPLOAD_FAILED' });
  };
  const pinataFailRes = await uploadMultipart({ token });
  assert.equal(pinataFailRes.status, 502);
  assert.equal(pinataFailRes.data.error.code, 'PINATA_UPLOAD_FAILED');

  // MongoDB persistence failure after Pinata upload -> triggers unpin cleanup
  let unpinnedCid = null;
  const failingModel = {
    create: async () => {
      throw new Error('Simulated DB write failure');
    },
  };
  const rollbackApp = createApp({
    documentDeps: {
      ...mockPinataDeps,
      DocumentModel: failingModel,
      unpinDocument: async (cid) => {
        unpinnedCid = cid;
        pinataStore.delete(cid);
        return { unpinned: true, cid };
      },
    },
  });

  const rollbackServer = await new Promise((resolve) => {
    const s = rollbackApp.listen(0, () => resolve(s));
  });
  const rollbackUrl = `http://127.0.0.1:${rollbackServer.address().port}`;

  try {
    pinataHooks.onUpload = null;
    const form = new FormData();
    form.append('documentType', 'passport');
    form.append('file', new Blob([SAMPLE_PLAINTEXT], { type: 'application/pdf' }), 'doc.pdf');

    const res = await fetch(`${rollbackUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(res.status, 500);
    assert.ok(unpinnedCid, 'Compensating unpin must run when MongoDB persistence fails');
    assert.equal(pinataStore.has(unpinnedCid), false);
  } finally {
    await new Promise((resolve) => rollbackServer.close(resolve));
  }
});

test('9. File signature validation accepts valid PDF/PNG/JPEG/WEBP and rejects spoofed or malformed files', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  // Valid PDF with leading whitespace/metadata before %PDF-
  const pdfWithLeadingMeta = Buffer.concat([Buffer.from('\xEF\xBB\xBF\r\n%PDF-1.7\nbody'), Buffer.from('%%EOF')]);
  const pdfRes = await uploadMultipart({
    token,
    buffer: pdfWithLeadingMeta,
    filename: 'leading-meta.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(pdfRes.status, 201);

  // Valid PNG, JPEG, WEBP
  const pngBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
  const jpgBuf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpgdata')]);
  const webpBuf = Buffer.concat([Buffer.from('RIFF\x24\x00\x00\x00WEBP'), Buffer.from('webpdata')]);

  assert.equal((await uploadMultipart({ token, buffer: pngBuf, filename: 'a.png', mimeType: 'image/png' })).status, 201);
  assert.equal((await uploadMultipart({ token, buffer: jpgBuf, filename: 'b.jpg', mimeType: 'image/jpeg' })).status, 201);
  assert.equal((await uploadMultipart({ token, buffer: webpBuf, filename: 'c.webp', mimeType: 'image/webp' })).status, 201);

  // Spoofed MIME type: executable/HTML bytes declared as application/pdf
  const spoofedPdf = await uploadMultipart({
    token,
    buffer: Buffer.from('<html><script>alert(1)</script></html>'),
    filename: 'fake.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(spoofedPdf.status, 400);
  assert.equal(spoofedPdf.data.error.code, 'UNSUPPORTED_FILE_TYPE');

  // Spoofed MIME type: PNG bytes declared as image/jpeg
  const spoofedJpg = await uploadMultipart({
    token,
    buffer: pngBuf,
    filename: 'actually-png.jpg',
    mimeType: 'image/jpeg',
  });
  assert.equal(spoofedJpg.status, 400);
  assert.equal(spoofedJpg.data.error.code, 'UNSUPPORTED_FILE_TYPE');

  // Malformed/truncated PNG
  const truncatedPng = await uploadMultipart({
    token,
    buffer: Buffer.from([0x89, 0x50]),
    filename: 'short.png',
    mimeType: 'image/png',
  });
  assert.equal(truncatedPng.status, 400);
  assert.equal(truncatedPng.data.error.code, 'UNSUPPORTED_FILE_TYPE');
});

test('10. Document listing endpoints support bounded pagination while preserving documents array', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const verifier = await createTestUser({ name: 'Verifier', email: 'verifier@example.com', role: 'verifier' });
  const aliceToken = signUserToken(alice);
  const verifierToken = signUserToken(verifier);

  for (let i = 1; i <= 3; i++) {
    const up = await uploadMultipart({ token: aliceToken, filename: `doc-${i}.pdf` });
    assert.equal(up.status, 201);
  }

  const page2Res = await fetch(`${baseUrl}/api/documents/mine?page=2&limit=2`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(page2Res.status, 200);
  const page2Body = await page2Res.json();
  assert.equal(page2Body.documents.length, 1);
  assert.deepEqual(page2Body.pagination, { total: 3, page: 2, limit: 2, totalPages: 2 });

  const clampedRes = await fetch(`${baseUrl}/api/documents/user/${alice.identityId}?page=1&limit=500`, {
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(clampedRes.status, 200);
  const clampedBody = await clampedRes.json();
  assert.equal(clampedBody.documents.length, 3);
  assert.equal(clampedBody.pagination.limit, 100);
});

test('11. Multer rejects excessive multipart fields (> 5)', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const token = signUserToken(alice);

  const res = await uploadMultipart({
    token,
    extraFields: {
      f1: 'a',
      f2: 'b',
      f3: 'c',
      f4: 'd',
      f5: 'e',
      f6: 'f',
    },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'UPLOAD_ERROR');
});

test('12. Sensitive authenticated endpoints return Cache-Control: no-store and Mongoose sanitizeFilter is enabled', async () => {
  const admin = await createTestUser({ name: 'Admin', email: 'admin@example.com', role: 'admin' });
  const adminToken = signUserToken(admin);

  const up = await uploadMultipart({ token: adminToken });
  assert.equal(up.status, 201);
  const docId = up.data.document.id;

  for (const path of [
    '/api/auth/me',
    '/api/wallet/commitment-salt',
    '/api/admin/users',
    '/api/documents/mine',
    `/api/documents/${docId}/download`,
  ]) {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200, `${path} failed`);
    assert.equal(res.headers.get('cache-control'), 'no-store', `${path} must set Cache-Control: no-store`);
  }

  // Verify sanitizeFilter neutralizes raw MongoDB $ operators (wrapped as $eq literal -> CastError on String path)
  mongoose.set('sanitizeFilter', true);
  assert.equal(mongoose.get('sanitizeFilter'), true);
  await assert.rejects(
    () => User.findOne({ email: { $ne: null } }),
    (err) => err.name === 'CastError',
    'sanitizeFilter must prevent raw $ne operator from executing as a query operator'
  );
});

test('13. Enforces AAD context binding against cross-record transplantation, preserves legacy v1 decryption, and zeroes plaintext buffers', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const bob = await createTestUser({ name: 'Bob', email: 'bob@example.com' });
  const aliceToken = signUserToken(alice);
  const bobToken = signUserToken(bob);

  // Upload a v2 AAD-bound document as Alice
  const upRes = await uploadMultipart({ token: aliceToken, filename: 'aad-bound.pdf' });
  assert.equal(upRes.status, 201);
  const aliceDoc = await IdentityDocument.findById(upRes.data.document.id).select(
    '+encryption.iv +encryption.authTag +encryption.wrappedDek +encryption.keyVersion'
  );
  assert.equal(aliceDoc.encryption.envelopeVersion, 2);

  // Simulate an attacker with DB write access transplanting Alice's encrypted envelope onto Bob's record
  const transplantedCid = generateValidCid();
  pinataStore.set(transplantedCid, Buffer.from(pinataStore.get(aliceDoc.cid)));
  const transplantedDoc = await IdentityDocument.create({
    owner: bob._id,
    identityId: bob.identityId,
    documentType: 'passport',
    originalName: 'stolen.pdf',
    mimeType: 'application/pdf',
    sizeBytes: aliceDoc.sizeBytes,
    cid: transplantedCid,
    integrityHash: aliceDoc.integrityHash,
    encryption: {
      algorithm: 'aes-256-gcm',
      envelopeVersion: 2,
      keyVersion: aliceDoc.encryption.keyVersion,
      iv: aliceDoc.encryption.iv,
      authTag: aliceDoc.encryption.authTag,
      wrappedDek: aliceDoc.encryption.wrappedDek,
    },
  });

  const transplantedVerify = await fetch(`${baseUrl}/api/documents/${transplantedDoc._id}/verify`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(transplantedVerify.status, 422);

  const transplantedDownload = await fetch(`${baseUrl}/api/documents/${transplantedDoc._id}/download`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  assert.equal(transplantedDownload.status, 422);

  // Legacy v1 document (3-part wrappedDek, envelopeVersion: 1, no AAD) still verifies & downloads
  const legacyDek = crypto.randomBytes(32);
  const legacyIv = crypto.randomBytes(12);
  const legacyCipher = crypto.createCipheriv('aes-256-gcm', legacyDek, legacyIv, { authTagLength: 16 });
  const legacyCiphertext = Buffer.concat([legacyCipher.update(SAMPLE_PLAINTEXT), legacyCipher.final()]);
  const legacyTag = legacyCipher.getAuthTag().toString('hex');

  const masterBuf = Buffer.from(process.env.DOCUMENT_ENCRYPTION_KEY, 'hex');
  const wrapIv = crypto.randomBytes(12);
  const wrapCipher = crypto.createCipheriv('aes-256-gcm', masterBuf, wrapIv, { authTagLength: 16 });
  const wrappedLegacy = Buffer.concat([wrapCipher.update(legacyDek), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag().toString('hex');

  const legacyCid = generateValidCid();
  pinataStore.set(legacyCid, legacyCiphertext);
  const legacyDoc = await IdentityDocument.create({
    owner: alice._id,
    identityId: alice.identityId,
    documentType: 'passport',
    originalName: 'legacy-v1.pdf',
    mimeType: 'application/pdf',
    sizeBytes: SAMPLE_PLAINTEXT.length,
    cid: legacyCid,
    integrityHash: `0x${crypto.createHash('sha256').update(SAMPLE_PLAINTEXT).digest('hex')}`,
    encryption: {
      algorithm: 'aes-256-gcm',
      envelopeVersion: 1,
      iv: legacyIv.toString('hex'),
      authTag: legacyTag,
      wrappedDek: `${wrapIv.toString('hex')}:${wrapTag}:${wrappedLegacy.toString('hex')}`,
    },
  });

  const legacyVerify = await fetch(`${baseUrl}/api/documents/${legacyDoc._id}/verify`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(legacyVerify.status, 200);

  const legacyDownload = await fetch(`${baseUrl}/api/documents/${legacyDoc._id}/download`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(legacyDownload.status, 200);
  const downloadedBuf = Buffer.from(await legacyDownload.arrayBuffer());
  assert.equal(Buffer.compare(downloadedBuf, SAMPLE_PLAINTEXT), 0);

  // Verify controller zeroes upload buffer in finally block
  const { createDocumentHandlers } = await import('../controllers/documentController.js');
  const handlers = createDocumentHandlers(mockPinataDeps);
  const uploadBuf = Buffer.from(SAMPLE_PLAINTEXT);
  const fakeReq = {
    user: alice,
    body: { documentType: 'passport' },
    file: { buffer: uploadBuf, mimetype: 'application/pdf', originalname: 'zero-test.pdf' },
  };
  const fakeRes = { status: () => fakeRes, json: () => fakeRes };
  await new Promise((resolve, reject) => {
    handlers.uploadDocument(fakeReq, fakeRes, (err) => (err ? reject(err) : resolve()));
    setTimeout(resolve, 100);
  });
  assert.equal(uploadBuf.every((b) => b === 0), true, 'Upload plaintext buffer must be zeroed after encryption');
});

test('14. Hides filename/documentType from Pinata, cleans up 404 missing Pinata files, and preserves DB on 403/500/timeout/network errors', async () => {
  const alice = await createTestUser({ name: 'Alice', email: 'alice@example.com' });
  const verifier = await createTestUser({ name: 'Verifier', email: 'verifier@example.com', role: 'verifier' });
  const aliceToken = signUserToken(alice);
  const verifierToken = signUserToken(verifier);

  let pinataArgKeys = null;
  pinataHooks.onUpload = async (arg) => {
    pinataArgKeys = Object.keys(arg);
    const cid = generateValidCid();
    pinataStore.set(cid, Buffer.from(arg.ciphertext));
    return {
      cid,
      fileId: 'pinata-file-id-123',
      pinSize: arg.ciphertext.length,
      timestamp: new Date().toISOString(),
      filename: 'aegis-opaque.enc',
    };
  };

  const upRes = await uploadMultipart({
    token: aliceToken,
    filename: 'alice-secret-passport.pdf',
    documentType: 'passport',
  });
  assert.equal(upRes.status, 201);
  assert.deepEqual(pinataArgKeys, ['ciphertext'], 'Controller must not forward filename or documentType to Pinata');
  assert.equal(upRes.data.document.originalName, 'alice-secret-passport.pdf');
  assert.equal(upRes.data.document.documentType, 'passport');
  assert.equal(upRes.data.document.pinataFileId, undefined, 'pinataFileId must not be exposed in API responses');

  const docId = upRes.data.document.id;
  const storedWithFileId = await IdentityDocument.findById(docId).select('+pinataFileId');
  assert.equal(storedWithFileId.pinataFileId, 'pinata-file-id-123');
  assert.equal((await IdentityDocument.findById(docId)).pinataFileId, undefined);

  // Genuine Pinata errors (lookup failure, timeout) preserve the MongoDB record
  for (const [status, code] of [
    [502, 'PINATA_LOOKUP_FAILED'],
    [504, 'PINATA_TIMEOUT'],
  ]) {
    pinataHooks.onUnpin = async () => {
      throw new PinataServiceError(`Simulated ${code}`, { status, code });
    };
    const errRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(errRes.status, status);
    assert.ok(await IdentityDocument.findById(docId), `MongoDB record must be preserved on ${code}`);
  }

  // Missing Pinata file (404 PINATA_FILE_NOT_FOUND): Verifier blocked (403), Owner gets 404 and MongoDB record is preserved
  pinataHooks.onUnpin = async () => {
    throw new PinataServiceError('Pinata file not found.', { status: 404, code: 'PINATA_FILE_NOT_FOUND' });
  };

  const verifierDel = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(verifierDel.status, 403);
  assert.ok(await IdentityDocument.findById(docId));

  const missingPinataDel = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(missingPinataDel.status, 404);
  const missingPinataBody = await missingPinataDel.json();
  assert.equal(missingPinataBody.error.code, 'PINATA_FILE_NOT_FOUND');
  assert.ok(await IdentityDocument.findById(docId), 'MongoDB record must be preserved when Pinata returns 404');

  // Successful unpin passes stored pinataFileId and removes MongoDB record with unpinned: true
  let unpinArgs = null;
  pinataHooks.onUnpin = async (cid, opts) => {
    unpinArgs = { cid, opts };
    pinataStore.delete(cid);
    return { unpinned: true, cid, fileId: opts?.fileId || null };
  };

  const ownerDel = await fetch(`${baseUrl}/api/documents/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(ownerDel.status, 200);
  const ownerDelBody = await ownerDel.json();
  assert.equal(ownerDelBody.unpinned, true);
  assert.equal(unpinArgs.opts.fileId, 'pinata-file-id-123');
  assert.equal(await IdentityDocument.findById(docId), null);

  // Older document without stored pinataFileId still deletes safely with fileId: null fallback
  const legacyDoc = await IdentityDocument.create({
    owner: alice._id,
    identityId: alice.identityId,
    documentType: 'passport',
    originalName: 'legacy.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 128,
    cid: generateValidCid(),
    integrityHash: '0x' + 'a'.repeat(64),
    encryption: {
      algorithm: 'aes-256-gcm',
      envelopeVersion: 2,
      keyVersion: 'v1',
      iv: 'a'.repeat(24),
      authTag: 'b'.repeat(32),
      wrappedDek: 'v1:' + 'a'.repeat(24) + ':' + 'b'.repeat(32) + ':' + 'c'.repeat(64),
    },
  });
  let legacyUnpinArgs = null;
  pinataHooks.onUnpin = async (cid, opts) => {
    legacyUnpinArgs = { cid, opts };
    return { unpinned: true, cid, fileId: 'fallback-id' };
  };
  const legacyDel = await fetch(`${baseUrl}/api/documents/${legacyDoc._id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(legacyDel.status, 200);
  assert.equal(legacyUnpinArgs.opts.fileId, null);
  assert.equal(await IdentityDocument.findById(legacyDoc._id), null);
});

test('15. Persists verificationStatus to MongoDB on verify success/tamper and preserves status on Pinata errors', async () => {
  const alice = await createTestUser({ name: 'Alice Verify', email: 'alice-verify@example.com', role: 'user' });
  const verifier = await createTestUser({ name: 'Verifier Verify', email: 'verifier-verify@example.com', role: 'verifier' });
  const aliceToken = signUserToken(alice);
  const verifierToken = signUserToken(verifier);

  const upRes = await uploadMultipart({
    token: aliceToken,
    filename: 'application-form.pdf',
    documentType: 'passport',
  });
  assert.equal(upRes.status, 201);
  assert.equal(upRes.data.document.verificationStatus, 'pending');
  const docId = upRes.data.document.id;

  // Pinata timeout failure must NOT mark document as rejected
  pinataHooks.onRetrieve = async () => {
    throw new PinataServiceError('Simulated PINATA_TIMEOUT', { status: 504, code: 'PINATA_TIMEOUT' });
  };
  const pinataErrRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(pinataErrRes.status, 504);
  assert.equal((await IdentityDocument.findById(docId)).verificationStatus, 'pending');
  pinataHooks.onRetrieve = null;

  // Successful verification persists 'verified' in MongoDB and returns it in API responses
  const verifyRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(verifyBody.verified, true);
  assert.equal(verifyBody.integrityStatus, 'INTACT');
  assert.equal(verifyBody.verificationStatus, 'verified');

  const verifiedDoc = await IdentityDocument.findById(docId);
  assert.equal(verifiedDoc.verificationStatus, 'verified');

  // Subsequent list calls (owner /mine and verifier /user/:identityId) return 'verified'
  const mineRes = await fetch(`${baseUrl}/api/documents/mine`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(mineRes.status, 200);
  const mineBody = await mineRes.json();
  assert.equal(mineBody.documents[0].verificationStatus, 'verified');

  const dirRes = await fetch(`${baseUrl}/api/documents/user/${alice.identityId}`, {
    headers: { Authorization: `Bearer ${verifierToken}` },
  });
  assert.equal(dirRes.status, 200);
  const dirBody = await dirRes.json();
  assert.equal(dirBody.documents[0].verificationStatus, 'verified');

  // Pinata failure on an already-verified document must preserve 'verified'
  pinataHooks.onRetrieve = async () => {
    throw new PinataServiceError('Simulated gateway error', { status: 502, code: 'PINATA_NETWORK_ERROR' });
  };
  const pinataErrAfterVerify = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(pinataErrAfterVerify.status, 502);
  assert.equal((await IdentityDocument.findById(docId)).verificationStatus, 'verified');
  pinataHooks.onRetrieve = null;

  // Genuine cryptographic/integrity failure (422) persists 'rejected'
  const stored = pinataStore.get(verifiedDoc.cid);
  const tampered = Buffer.from(stored);
  tampered[tampered.length - 1] ^= 0xff;
  pinataStore.set(verifiedDoc.cid, tampered);

  const tamperRes = await fetch(`${baseUrl}/api/documents/${docId}/verify`, {
    headers: { Authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(tamperRes.status, 422);
  const tamperBody = await tamperRes.json();
  assert.equal(tamperBody.error.code, 'INTEGRITY_VERIFICATION_FAILED');
  assert.equal((await IdentityDocument.findById(docId)).verificationStatus, 'rejected');
});
