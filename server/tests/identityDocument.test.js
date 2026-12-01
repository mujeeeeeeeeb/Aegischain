import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';

const { default: IdentityDocument } = await import('../models/IdentityDocument.js');
const { default: User } = await import('../models/User.js');

const VALID_CID_1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
const VALID_CID_2 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';
const VALID_HASH = `0x${crypto.createHash('sha256').update('synthetic-doc').digest('hex')}`;
const VALID_IV = crypto.randomBytes(12).toString('hex');
const VALID_TAG = crypto.randomBytes(16).toString('hex');
const VALID_WRAPPED_DEK = `${crypto.randomBytes(12).toString('hex')}:${crypto.randomBytes(16).toString('hex')}:${crypto.randomBytes(32).toString('hex')}`;

let mongod;
let sampleUser;

function buildValidDoc(overrides = {}) {
  return {
    owner: sampleUser._id,
    identityId: sampleUser.identityId,
    documentType: 'passport',
    originalName: 'synthetic-passport.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024,
    cid: VALID_CID_1,
    integrityHash: VALID_HASH,
    encryption: {
      algorithm: 'aes-256-gcm',
      iv: VALID_IV,
      authTag: VALID_TAG,
      wrappedDek: VALID_WRAPPED_DEK,
    },
    ...overrides,
  };
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await IdentityDocument.syncIndexes();
});

beforeEach(async () => {
  await IdentityDocument.deleteMany({});
  await User.deleteMany({});
  sampleUser = await User.create({
    identityId: 'did:aegischain:11111111-2222-3333-4444-555555555555',
    name: 'Test Owner',
    email: 'owner@example.com',
    passwordHash: '$2a$12$abcdefghijklmnopqrstuvwxyz01234567890123456789012345',
    role: 'user',
  });
});

after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('1. Successful document metadata creation persists safe defaults and strips secrets from JSON', async () => {
  const created = await IdentityDocument.create(buildValidDoc());

  assert.equal(created.documentType, 'passport');
  assert.equal(created.verificationStatus, 'pending');
  assert.equal(created.anchorTxHash, null);
  assert.equal(created.encryption.algorithm, 'aes-256-gcm');
  assert.ok(created.uploadedAt instanceof Date);

  const json = created.toJSON();
  assert.equal(json.encryption.iv, undefined);
  assert.equal(json.encryption.authTag, undefined);
  assert.equal(json.encryption.wrappedDek, undefined);

  const safe = created.toSafeMetadata();
  assert.equal(safe.cid, VALID_CID_1);
  assert.equal(safe.encryption.iv, undefined);
  assert.equal(safe.encryption.wrappedDek, undefined);
});

test('2. Required field validation rejects incomplete document metadata', async () => {
  await assert.rejects(
    () => IdentityDocument.create({}),
    (err) =>
      err.name === 'ValidationError' &&
      Boolean(err.errors.owner) &&
      Boolean(err.errors.identityId) &&
      Boolean(err.errors.documentType) &&
      Boolean(err.errors.originalName) &&
      Boolean(err.errors.mimeType) &&
      Boolean(err.errors.sizeBytes) &&
      Boolean(err.errors.cid) &&
      Boolean(err.errors.integrityHash) &&
      Boolean(err.errors.encryption)
  );
});

test('3. Invalid document type is rejected', async () => {
  await assert.rejects(
    () => IdentityDocument.create(buildValidDoc({ documentType: 'secret_diary' })),
    (err) => err.name === 'ValidationError' && Boolean(err.errors.documentType)
  );
});

test('4. Invalid CID is rejected', async () => {
  await assert.rejects(
    () => IdentityDocument.create(buildValidDoc({ cid: 'not-a-valid-ipfs-cid' })),
    (err) => err.name === 'ValidationError' && Boolean(err.errors.cid)
  );
});

test('5. Invalid integrity hash is rejected', async () => {
  await assert.rejects(
    () => IdentityDocument.create(buildValidDoc({ integrityHash: '0x1234' })),
    (err) => err.name === 'ValidationError' && Boolean(err.errors.integrityHash)
  );
});

test('6. Unique CID constraint rejects duplicate CIDs', async () => {
  await IdentityDocument.create(buildValidDoc({ cid: VALID_CID_2 }));
  await assert.rejects(
    () => IdentityDocument.create(buildValidDoc({ cid: VALID_CID_2 })),
    (err) => err.code === 11000
  );
});

test('7. Sensitive encryption metadata is excluded from default queries and only accessible when explicitly selected', async () => {
  const created = await IdentityDocument.create(buildValidDoc());

  const defaultDoc = await IdentityDocument.findById(created._id);
  assert.equal(defaultDoc.encryption.algorithm, 'aes-256-gcm');
  assert.equal(defaultDoc.encryption.iv, undefined);
  assert.equal(defaultDoc.encryption.authTag, undefined);
  assert.equal(defaultDoc.encryption.wrappedDek, undefined);

  const explicitDoc = await IdentityDocument.findById(created._id).select(
    '+encryption.iv +encryption.authTag +encryption.wrappedDek'
  );
  assert.equal(explicitDoc.encryption.iv, VALID_IV);
  assert.equal(explicitDoc.encryption.authTag, VALID_TAG);
  assert.equal(explicitDoc.encryption.wrappedDek, VALID_WRAPPED_DEK);

  // Even when explicitly selected, JSON serialization strips sensitive fields
  const serialized = explicitDoc.toJSON();
  assert.equal(serialized.encryption.iv, undefined);
  assert.equal(serialized.encryption.authTag, undefined);
  assert.equal(serialized.encryption.wrappedDek, undefined);
});

test('8. Owner, identityId, and unique CID indexes exist on the collection', async () => {
  const indexes = await IdentityDocument.collection.indexes();
  const hasOwnerIndex = indexes.some((idx) => idx.key.owner === 1);
  const hasIdentityIndex = indexes.some((idx) => idx.key.identityId === 1);
  const cidIndex = indexes.find((idx) => idx.key.cid === 1);

  assert.equal(hasOwnerIndex, true);
  assert.equal(hasIdentityIndex, true);
  assert.ok(cidIndex && cidIndex.unique === true);
});
