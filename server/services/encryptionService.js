import crypto from 'node:crypto';
import { env, parseEncryptionKey } from '../config/env.js';

export const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
export const CURRENT_ENVELOPE_VERSION = 2;
export const DEK_BYTE_LENGTH = 32;
export const IV_BYTE_LENGTH = 12;
export const AUTH_TAG_BYTE_LENGTH = 16;

const KEY_VERSION_REGEX = /^v[1-9][0-9]*$/;
const ZERO_KEY_32 = Buffer.alloc(32, 0);

/**
 * Builds deterministic Additional Authenticated Data (AAD) binding encrypted payloads
 * and wrapped DEKs to their document context (DID, owner ID, and envelope version).
 */
export function buildEncryptionAad({
  identityId = '',
  ownerId = '',
  envelopeVersion = CURRENT_ENVELOPE_VERSION,
} = {}) {
  return Buffer.from(
    JSON.stringify({
      v: Number(envelopeVersion),
      identityId: String(identityId || ''),
      ownerId: String(ownerId || ''),
    }),
    'utf8'
  );
}

function normalizeKeyOptions(keyOrOptions) {
  if (keyOrOptions === null || keyOrOptions === undefined) {
    return {
      activeVersion: env.documentEncryptionKeyVersion || 'v1',
      keysByVersion: env.documentEncryptionKeys || {},
      singleKey: env.documentEncryptionKey || null,
    };
  }

  if (Buffer.isBuffer(keyOrOptions) || typeof keyOrOptions === 'string') {
    const parsed = resolveMasterKey(keyOrOptions);
    return {
      activeVersion: 'v1',
      keysByVersion: { v1: parsed },
      singleKey: parsed,
    };
  }

  if (typeof keyOrOptions === 'object') {
    if (keyOrOptions.keysByVersion) {
      return {
        activeVersion: keyOrOptions.activeVersion || 'v1',
        keysByVersion: keyOrOptions.keysByVersion,
        singleKey: keyOrOptions.activeKey || keyOrOptions.keysByVersion[keyOrOptions.activeVersion || 'v1'] || null,
      };
    }
    if (keyOrOptions.masterKey) {
      const parsed = resolveMasterKey(keyOrOptions.masterKey);
      const ver = keyOrOptions.keyVersion || 'v1';
      return {
        activeVersion: ver,
        keysByVersion: { [ver]: parsed },
        singleKey: parsed,
      };
    }
  }

  throw new Error('Invalid encryption key configuration.');
}

/**
 * Resolves and validates a 32-byte non-zero master Key Encryption Key (KEK).
 * Never logs or embeds key material in error messages.
 */
export function resolveMasterKey(masterKeyOverride = null, requestedVersion = null) {
  let keyBuffer = null;

  if (masterKeyOverride !== null && masterKeyOverride !== undefined) {
    if (Buffer.isBuffer(masterKeyOverride)) {
      keyBuffer = masterKeyOverride;
    } else if (typeof masterKeyOverride === 'string') {
      keyBuffer = parseEncryptionKey(masterKeyOverride);
    } else if (typeof masterKeyOverride === 'object') {
      const normalized = normalizeKeyOptions(masterKeyOverride);
      const targetVersion = requestedVersion || normalized.activeVersion;
      keyBuffer = requestedVersion
        ? normalized.keysByVersion?.[targetVersion] || null
        : normalized.singleKey || normalized.keysByVersion?.[targetVersion] || null;
      if (requestedVersion && !keyBuffer) {
        throw new Error(`Unknown encryption key version "${requestedVersion}".`);
      }
    } else {
      throw new Error('Master encryption key must be a 32-byte Buffer or encoded string.');
    }
  } else {
    const targetVersion = requestedVersion || env.documentEncryptionKeyVersion || 'v1';
    if (requestedVersion) {
      keyBuffer = env.documentEncryptionKeys?.[targetVersion] || null;
      if (!keyBuffer) {
        throw new Error(`Unknown encryption key version "${targetVersion}".`);
      }
    } else {
      keyBuffer = env.documentEncryptionKey || env.documentEncryptionKeys?.[targetVersion] || null;
    }
  }

  if (!Buffer.isBuffer(keyBuffer) || keyBuffer.length !== DEK_BYTE_LENGTH) {
    throw new Error('DOCUMENT_ENCRYPTION_KEY is missing or is not exactly 32 bytes.');
  }
  if (keyBuffer.equals(ZERO_KEY_32)) {
    throw new Error('DOCUMENT_ENCRYPTION_KEY must not be an all-zero key.');
  }

  return keyBuffer;
}

/**
 * Wraps a 32-byte DEK using the master KEK with AES-256-GCM.
 * Versioned format: "<keyVersion>:<iv_hex>:<auth_tag_hex>:<wrapped_dek_hex>"
 * Legacy format (when keyVersion is null): "<iv_hex>:<auth_tag_hex>:<wrapped_dek_hex>"
 */
export function wrapDek(dek, masterKeyOverride = null, { keyVersion = null, aad = null } = {}) {
  if (!Buffer.isBuffer(dek) || dek.length !== DEK_BYTE_LENGTH) {
    throw new Error('DEK must be exactly 32 bytes.');
  }

  if (keyVersion !== null && !KEY_VERSION_REGEX.test(keyVersion)) {
    throw new Error('Invalid keyVersion format.');
  }

  const masterKey = resolveMasterKey(masterKeyOverride, keyVersion);
  const wrapIv = crypto.randomBytes(IV_BYTE_LENGTH);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, masterKey, wrapIv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  if (aad) {
    cipher.setAAD(aad);
  }

  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  const wrapTag = cipher.getAuthTag();
  const payload = `${wrapIv.toString('hex')}:${wrapTag.toString('hex')}:${wrapped.toString('hex')}`;

  return keyVersion ? `${keyVersion}:${payload}` : payload;
}

/**
 * Unwraps a previously wrapped DEK using the master KEK.
 * Supports both versioned v2 envelopes (4 parts + AAD) and legacy unversioned envelopes (3 parts).
 * Never silently falls back to legacy decryption when a versioned envelope fails authentication.
 */
export function unwrapDek(
  wrappedDek,
  masterKeyOverride = null,
  { aad = null, expectedEnvelopeVersion = null } = {}
) {
  if (typeof wrappedDek !== 'string' || !wrappedDek.trim()) {
    throw new Error('Wrapped DEK is required.');
  }

  const parts = wrappedDek.split(':');
  let keyVersion = null;
  let ivHex;
  let tagHex;
  let cipherHex;
  let detectedEnvelopeVersion;

  if (parts.length === 4) {
    [keyVersion, ivHex, tagHex, cipherHex] = parts;
    if (!KEY_VERSION_REGEX.test(keyVersion)) {
      throw new Error('Invalid wrapped DEK key version.');
    }
    detectedEnvelopeVersion = 2;
  } else if (parts.length === 3) {
    [ivHex, tagHex, cipherHex] = parts;
    detectedEnvelopeVersion = 1;
  } else {
    throw new Error('Invalid wrapped DEK format.');
  }

  if (
    expectedEnvelopeVersion !== null &&
    expectedEnvelopeVersion !== undefined &&
    Number(expectedEnvelopeVersion) !== detectedEnvelopeVersion
  ) {
    throw new Error('Encryption envelope version mismatch.');
  }

  if (
    !/^[0-9a-fA-F]{24}$/.test(ivHex) ||
    !/^[0-9a-fA-F]{32}$/.test(tagHex) ||
    !/^[0-9a-fA-F]{64}$/.test(cipherHex)
  ) {
    throw new Error('Invalid wrapped DEK encoding.');
  }

  const masterKey = resolveMasterKey(masterKeyOverride, keyVersion);
  const wrapIv = Buffer.from(ivHex, 'hex');
  const wrapTag = Buffer.from(tagHex, 'hex');
  const wrapped = Buffer.from(cipherHex, 'hex');

  const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, masterKey, wrapIv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  if (detectedEnvelopeVersion === 2 && aad) {
    decipher.setAAD(aad);
  }
  decipher.setAuthTag(wrapTag);

  const dek = Buffer.concat([decipher.update(wrapped), decipher.final()]);
  if (dek.length !== DEK_BYTE_LENGTH) {
    dek.fill(0);
    throw new Error('Unwrapped DEK has invalid length.');
  }

  return dek;
}

/**
 * Computes the SHA-256 integrity hash of a plaintext document buffer.
 * Returned as a 0x-prefixed 66-character lowercase hex string (bytes32-compatible).
 */
export function computeIntegrityHash(plaintextBuffer) {
  if (!Buffer.isBuffer(plaintextBuffer)) {
    throw new TypeError('Document payload must be a Buffer.');
  }
  return `0x${crypto.createHash('sha256').update(plaintextBuffer).digest('hex')}`;
}

/**
 * Encrypts a plaintext document buffer using envelope encryption (AES-256-GCM, v2).
 * Generates a unique 32-byte DEK and 12-byte IV per document, binds both document
 * encryption and wrapped DEK to AAD context, and returns ciphertext + metadata.
 */
export function encryptDocument(plaintextBuffer, keyOrOptions = null) {
  if (!Buffer.isBuffer(plaintextBuffer)) {
    throw new TypeError('Document payload must be a Buffer.');
  }

  const isOptionsObj =
    keyOrOptions &&
    typeof keyOrOptions === 'object' &&
    !Buffer.isBuffer(keyOrOptions);

  const keySource = isOptionsObj
    ? (keyOrOptions.keysByVersion
        ? keyOrOptions
        : keyOrOptions.keyring || keyOrOptions.masterKey || null)
    : keyOrOptions;
  const normalized = normalizeKeyOptions(keySource);
  const keyVersion = (isOptionsObj && keyOrOptions.keyVersion) || normalized.activeVersion || 'v1';
  const context = (isOptionsObj && keyOrOptions.context) || {};

  // Validate active key exists before proceeding
  resolveMasterKey(keySource, keyVersion);

  const aad = buildEncryptionAad({
    identityId: context.identityId || '',
    ownerId: context.ownerId || '',
    envelopeVersion: CURRENT_ENVELOPE_VERSION,
  });

  const integrityHash = computeIntegrityHash(plaintextBuffer);
  const dek = crypto.randomBytes(DEK_BYTE_LENGTH);
  const iv = crypto.randomBytes(IV_BYTE_LENGTH);

  try {
    const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, dek, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });
    cipher.setAAD(aad);

    const ciphertext = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const wrappedDek = wrapDek(dek, keySource, { keyVersion, aad });

    return {
      ciphertext,
      integrityHash,
      algorithm: ENCRYPTION_ALGORITHM,
      envelopeVersion: CURRENT_ENVELOPE_VERSION,
      keyVersion,
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      wrappedDek,
    };
  } finally {
    dek.fill(0);
  }
}

/**
 * Decrypts a ciphertext buffer and verifies GCM authentication, AAD context binding,
 * and SHA-256 integrity. Supports legacy v1 envelopes and versioned v2 envelopes
 * without ever falling back from v2 to v1 on authentication failure.
 */
export function decryptDocument(
  {
    ciphertext,
    iv,
    authTag,
    wrappedDek,
    expectedIntegrityHash = null,
    envelopeVersion = null,
    context = null,
  },
  keyOrOptions = null
) {
  if (!Buffer.isBuffer(ciphertext)) {
    throw new TypeError('Ciphertext must be a Buffer.');
  }
  if (typeof iv !== 'string' || !/^[0-9a-fA-F]{24}$/.test(iv)) {
    throw new Error('Invalid initialization vector (IV).');
  }
  if (typeof authTag !== 'string' || !/^[0-9a-fA-F]{32}$/.test(authTag)) {
    throw new Error('Invalid authentication tag.');
  }

  const isOptionsObj =
    keyOrOptions &&
    typeof keyOrOptions === 'object' &&
    !Buffer.isBuffer(keyOrOptions);
  const keySource = isOptionsObj
    ? (keyOrOptions.keysByVersion
        ? keyOrOptions
        : keyOrOptions.keyring || keyOrOptions.masterKey || null)
    : keyOrOptions;

  const isVersionedWrappedDek = typeof wrappedDek === 'string' && wrappedDek.split(':').length === 4;
  const effectiveVersion =
    envelopeVersion !== null && envelopeVersion !== undefined
      ? Number(envelopeVersion)
      : isVersionedWrappedDek
        ? CURRENT_ENVELOPE_VERSION
        : 1;

  const aad =
    effectiveVersion === CURRENT_ENVELOPE_VERSION
      ? buildEncryptionAad({
          identityId: context?.identityId || '',
          ownerId: context?.ownerId || '',
          envelopeVersion: CURRENT_ENVELOPE_VERSION,
        })
      : null;

  const dek = unwrapDek(wrappedDek, keySource, {
    aad,
    expectedEnvelopeVersion: effectiveVersion,
  });

  try {
    const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, dek, Buffer.from(iv, 'hex'), {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });
    if (effectiveVersion === CURRENT_ENVELOPE_VERSION && aad) {
      decipher.setAAD(aad);
    }
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const integrityHash = computeIntegrityHash(plaintext);

    if (expectedIntegrityHash !== null && expectedIntegrityHash !== undefined) {
      const normalizedExpected = String(expectedIntegrityHash).trim().toLowerCase();
      const normalizedActual = integrityHash.toLowerCase();
      if (
        normalizedExpected.length !== normalizedActual.length ||
        !crypto.timingSafeEqual(Buffer.from(normalizedExpected), Buffer.from(normalizedActual))
      ) {
        const err = new Error('Document integrity hash mismatch.');
        err.code = 'INTEGRITY_MISMATCH';
        throw err;
      }
    }

    return {
      plaintext,
      integrityHash,
      verified: true,
    };
  } finally {
    dek.fill(0);
  }
}
