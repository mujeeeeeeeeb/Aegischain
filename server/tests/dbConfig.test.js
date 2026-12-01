import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMongooseConnectOptions, sanitizeMongoUri } from '../config/db.js';

test('1. sanitizeMongoUri masks username and password credentials', () => {
  const uriWithCreds = 'mongodb+srv://adminUser:SuperSecretPass123@cluster0.abc.mongodb.net/aegischain?retryWrites=true';
  const sanitized = sanitizeMongoUri(uriWithCreds);
  assert.equal(sanitized, 'mongodb+srv://***:***@cluster0.abc.mongodb.net/aegischain?retryWrites=true');
  assert.equal(sanitized.includes('adminUser'), false);
  assert.equal(sanitized.includes('SuperSecretPass123'), false);
});

test('2. sanitizeMongoUri preserves connection strings without credentials', () => {
  const localUri = 'mongodb://127.0.0.1:27017/aegischain';
  assert.equal(sanitizeMongoUri(localUri), 'mongodb://127.0.0.1:27017/aegischain');
});

test('3. sanitizeMongoUri handles empty or invalid inputs safely', () => {
  assert.equal(sanitizeMongoUri(''), '');
  assert.equal(sanitizeMongoUri(null), '');
  assert.equal(sanitizeMongoUri(undefined), '');
});

test('4. getMongooseConnectOptions enforces TLS in production while preserving local dev options', () => {
  const prodOpts = getMongooseConnectOptions(true);
  assert.equal(prodOpts.tls, true);
  assert.equal(prodOpts.serverSelectionTimeoutMS, 2500);

  const devOpts = getMongooseConnectOptions(false);
  assert.equal('tls' in devOpts, false);
  assert.equal(devOpts.serverSelectionTimeoutMS, 2500);
});
