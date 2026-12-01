import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';

process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-secret-key-must-be-at-least-32-characters-long';

const { parseEncryptionKey, buildEncryptionKeyring } = await import('../config/env.js');

const {
  ENCRYPTION_ALGORITHM,
  CURRENT_ENVELOPE_VERSION,
  DEK_BYTE_LENGTH,
  IV_BYTE_LENGTH,
  AUTH_TAG_BYTE_LENGTH,
  buildEncryptionAad,
  resolveMasterKey,
  computeIntegrityHash,
  wrapDek,
  unwrapDek,
  encryptDocument,
  decryptDocument,
} = await import('../services/encryptionService.js');

const MASTER_KEY_A = crypto.randomBytes(32);
const MASTER_KEY_B = crypto.randomBytes(32);
const SAMPLE_DOC = Buffer.from('AegisChain synthetic test document payload - no real PII', 'utf8');
const SAMPLE_CONTEXT = {
  identityId: 'did:aegischain:11111111-2222-3333-4444-555555555555',
  ownerId: '65f000000000000000000001',
};

test('1. Encryption and decryption round trip (v2 + AAD) preserves plaintext and verifies SHA-256 integrity', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, {
    masterKey: MASTER_KEY_A,
    keyVersion: 'v1',
    context: SAMPLE_CONTEXT,
  });

  assert.equal(encrypted.algorithm, ENCRYPTION_ALGORITHM);
  assert.equal(encrypted.envelopeVersion, CURRENT_ENVELOPE_VERSION);
  assert.equal(encrypted.keyVersion, 'v1');
  assert.match(encrypted.wrappedDek, /^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.equal(Buffer.isBuffer(encrypted.ciphertext), true);
  assert.notEqual(encrypted.ciphertext.toString('utf8'), SAMPLE_DOC.toString('utf8'));
  assert.equal(Buffer.from(encrypted.iv, 'hex').length, IV_BYTE_LENGTH);
  assert.equal(Buffer.from(encrypted.authTag, 'hex').length, AUTH_TAG_BYTE_LENGTH);
  assert.match(encrypted.integrityHash, /^0x[0-9a-f]{64}$/);
  assert.equal(encrypted.integrityHash, computeIntegrityHash(SAMPLE_DOC));

  const decrypted = decryptDocument(
    {
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      wrappedDek: encrypted.wrappedDek,
      expectedIntegrityHash: encrypted.integrityHash,
      envelopeVersion: encrypted.envelopeVersion,
      context: SAMPLE_CONTEXT,
    },
    MASTER_KEY_A
  );

  assert.equal(decrypted.verified, true);
  assert.equal(decrypted.integrityHash, encrypted.integrityHash);
  assert.equal(Buffer.compare(decrypted.plaintext, SAMPLE_DOC), 0);
});

test('2. Separate uploads of identical plaintext generate unique DEKs, IVs, and ciphertexts', () => {
  const first = encryptDocument(SAMPLE_DOC, { masterKey: MASTER_KEY_A, context: SAMPLE_CONTEXT });
  const second = encryptDocument(SAMPLE_DOC, { masterKey: MASTER_KEY_A, context: SAMPLE_CONTEXT });

  assert.equal(first.integrityHash, second.integrityHash);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.wrappedDek, second.wrappedDek);
  assert.notEqual(first.ciphertext.toString('hex'), second.ciphertext.toString('hex'));

  const aad = buildEncryptionAad({ ...SAMPLE_CONTEXT, envelopeVersion: 2 });
  const dek1 = unwrapDek(first.wrappedDek, MASTER_KEY_A, { aad, expectedEnvelopeVersion: 2 });
  const dek2 = unwrapDek(second.wrappedDek, MASTER_KEY_A, { aad, expectedEnvelopeVersion: 2 });
  assert.equal(dek1.length, DEK_BYTE_LENGTH);
  assert.equal(dek2.length, DEK_BYTE_LENGTH);
  assert.notEqual(Buffer.compare(dek1, dek2), 0);
});

test('3. Rejects tampered ciphertext', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, MASTER_KEY_A);
  const tamperedCiphertext = Buffer.from(encrypted.ciphertext);
  tamperedCiphertext[0] ^= 0xff;

  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: tamperedCiphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          expectedIntegrityHash: encrypted.integrityHash,
        },
        MASTER_KEY_A
      ),
    /Unsupported state or unable to authenticate data/
  );
});

test('4. Rejects invalid authentication tag', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, MASTER_KEY_A);
  const badTagBuf = Buffer.from(encrypted.authTag, 'hex');
  badTagBuf[0] ^= 0x01;

  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: badTagBuf.toString('hex'),
          wrappedDek: encrypted.wrappedDek,
          expectedIntegrityHash: encrypted.integrityHash,
        },
        MASTER_KEY_A
      ),
    /Unsupported state or unable to authenticate data/
  );
});

test('5. Rejects incorrect master encryption key and tampered wrapped DEK', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, MASTER_KEY_A);

  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          expectedIntegrityHash: encrypted.integrityHash,
        },
        MASTER_KEY_B
      ),
    /Unsupported state or unable to authenticate data/
  );

  const parts = encrypted.wrappedDek.split(':');
  const flipped = Buffer.from(parts[3], 'hex');
  flipped[0] ^= 0xff;
  const tamperedWrappedDek = `${parts[0]}:${parts[1]}:${parts[2]}:${flipped.toString('hex')}`;

  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: tamperedWrappedDek,
          expectedIntegrityHash: encrypted.integrityHash,
        },
        MASTER_KEY_A
      ),
    /Unsupported state or unable to authenticate data/
  );
});

test('6. Rejects integrity hash mismatch even when GCM decryption succeeds', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, MASTER_KEY_A);
  const wrongHash = computeIntegrityHash(Buffer.from('different content'));

  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          expectedIntegrityHash: wrongHash,
        },
        MASTER_KEY_A
      ),
    (err) => err.code === 'INTEGRITY_MISMATCH' && /integrity hash mismatch/i.test(err.message)
  );
});

test('7. Key validation rejects missing, short, malformed, and all-zero master keys and duplicate key versions', () => {
  assert.throws(() => resolveMasterKey(Buffer.alloc(16)), /exactly 32 bytes/);
  assert.throws(() => resolveMasterKey('short-key'), /exactly 32 bytes/);
  assert.throws(() => resolveMasterKey(12345), /32-byte Buffer/);
  assert.throws(() => resolveMasterKey(Buffer.alloc(32, 0)), /all-zero/);
  assert.throws(() => parseEncryptionKey('00'.repeat(32)), /all-zero/);
  assert.throws(() => parseEncryptionKey(Buffer.alloc(32, 0).toString('base64')), /all-zero/);
  assert.equal(resolveMasterKey(MASTER_KEY_A.toString('hex')).length, 32);

  assert.throws(() => wrapDek(Buffer.alloc(16), MASTER_KEY_A), /DEK must be exactly 32 bytes/);
  assert.throws(() => unwrapDek('bad:format', MASTER_KEY_A), /Invalid wrapped DEK format/);

  assert.throws(
    () =>
      buildEncryptionKeyring({
        activeKeyRaw: MASTER_KEY_A.toString('hex'),
        activeVersionRaw: 'v2',
        previousKeysRaw: `v2:${MASTER_KEY_B.toString('hex')}`,
      }),
    /Duplicate encryption key version/
  );
});

test('8. Legacy unversioned v1 document decryption remains backward compatible without AAD', () => {
  const legacyDek = crypto.randomBytes(32);
  const legacyIv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, legacyDek, legacyIv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  const legacyCiphertext = Buffer.concat([cipher.update(SAMPLE_DOC), cipher.final()]);
  const legacyAuthTag = cipher.getAuthTag().toString('hex');
  const legacyWrappedDek = wrapDek(legacyDek, MASTER_KEY_A); // 3-part legacy format, no AAD

  assert.equal(legacyWrappedDek.split(':').length, 3);

  const decrypted = decryptDocument(
    {
      ciphertext: legacyCiphertext,
      iv: legacyIv.toString('hex'),
      authTag: legacyAuthTag,
      wrappedDek: legacyWrappedDek,
      expectedIntegrityHash: computeIntegrityHash(SAMPLE_DOC),
      envelopeVersion: 1,
    },
    MASTER_KEY_A
  );

  assert.equal(decrypted.verified, true);
  assert.equal(Buffer.compare(decrypted.plaintext, SAMPLE_DOC), 0);
});

test('9. Keyring selects active key for new uploads and decrypts older documents with previous keys', () => {
  const keyringV1 = buildEncryptionKeyring({
    activeKeyRaw: MASTER_KEY_A.toString('hex'),
    activeVersionRaw: 'v1',
  });

  const docV1 = encryptDocument(SAMPLE_DOC, { keyring: keyringV1, context: SAMPLE_CONTEXT });
  assert.equal(docV1.keyVersion, 'v1');
  assert.ok(docV1.wrappedDek.startsWith('v1:'));

  // Rotate active key to v2 while retaining v1 in previous keys
  const keyringV2 = buildEncryptionKeyring({
    activeKeyRaw: MASTER_KEY_B.toString('hex'),
    activeVersionRaw: 'v2',
    previousKeysRaw: `v1:${MASTER_KEY_A.toString('hex')}`,
  });

  const docV2 = encryptDocument(SAMPLE_DOC, { keyring: keyringV2, context: SAMPLE_CONTEXT });
  assert.equal(docV2.keyVersion, 'v2');
  assert.ok(docV2.wrappedDek.startsWith('v2:'));

  // Both v1 and v2 documents decrypt cleanly under keyringV2
  const dec1 = decryptDocument(
    {
      ciphertext: docV1.ciphertext,
      iv: docV1.iv,
      authTag: docV1.authTag,
      wrappedDek: docV1.wrappedDek,
      expectedIntegrityHash: docV1.integrityHash,
      envelopeVersion: 2,
      context: SAMPLE_CONTEXT,
    },
    keyringV2
  );
  const dec2 = decryptDocument(
    {
      ciphertext: docV2.ciphertext,
      iv: docV2.iv,
      authTag: docV2.authTag,
      wrappedDek: docV2.wrappedDek,
      expectedIntegrityHash: docV2.integrityHash,
      envelopeVersion: 2,
      context: SAMPLE_CONTEXT,
    },
    keyringV2
  );
  assert.equal(Buffer.compare(dec1.plaintext, SAMPLE_DOC), 0);
  assert.equal(Buffer.compare(dec2.plaintext, SAMPLE_DOC), 0);
});

test('10. Rejects AAD owner mismatch, AAD DID mismatch, and envelope version mismatch with no legacy fallback', () => {
  const encrypted = encryptDocument(SAMPLE_DOC, {
    masterKey: MASTER_KEY_A,
    keyVersion: 'v1',
    context: SAMPLE_CONTEXT,
  });

  // Owner mismatch
  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          envelopeVersion: 2,
          context: { ...SAMPLE_CONTEXT, ownerId: '65f000000000000000000999' },
        },
        MASTER_KEY_A
      ),
    /Unsupported state or unable to authenticate data/
  );

  // DID mismatch
  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          envelopeVersion: 2,
          context: { ...SAMPLE_CONTEXT, identityId: 'did:aegischain:99999999-9999-9999-9999-999999999999' },
        },
        MASTER_KEY_A
      ),
    /Unsupported state or unable to authenticate data/
  );

  // Envelope version mismatch (never falls back to legacy v1 when v2 envelope fails or mismatches)
  assert.throws(
    () =>
      decryptDocument(
        {
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
          envelopeVersion: 1,
          context: SAMPLE_CONTEXT,
        },
        MASTER_KEY_A
      ),
    /Encryption envelope version mismatch/
  );
});
