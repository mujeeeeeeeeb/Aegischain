import dotenv from 'dotenv';

dotenv.config();

// Fail fast: a missing or weak JWT secret must never silently fall back to a default.
const missing = ['MONGODB_URI', 'JWT_SECRET'].filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`Missing required environment variables: ${missing.join(', ')}. Copy .env.example to .env first.`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be at least 32 characters long.');
  process.exit(1);
}

const KEY_VERSION_REGEX = /^v[1-9][0-9]*$/;
const ZERO_KEY_32 = Buffer.alloc(32, 0);

/**
 * Validates and decodes a 32-byte master encryption key from hex (64 chars) or base64 (32 bytes decoded).
 * Rejects degenerate all-zero keys. Never logs or includes the key value in error messages.
 */
export function parseEncryptionKey(rawKey) {
  if (typeof rawKey !== 'string' || !rawKey.trim()) {
    return null;
  }
  const trimmed = rawKey.trim();
  let buf = null;

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    buf = Buffer.from(trimmed, 'hex');
  } else {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length === 32 && b64.toString('base64') === trimmed) {
      buf = b64;
    }
  }

  if (!buf) {
    throw new Error('DOCUMENT_ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters or 32-byte base64).');
  }
  if (buf.equals(ZERO_KEY_32)) {
    throw new Error('DOCUMENT_ENCRYPTION_KEY must not be an all-zero key.');
  }
  return buf;
}

/**
 * Builds a versioned master keyring from an active key/version and optional previous keys
 * ("v1:<key>,v2:<key>"). Validates key lengths and rejects duplicate key versions.
 */
export function buildEncryptionKeyring({
  activeKeyRaw = '',
  activeVersionRaw = 'v1',
  previousKeysRaw = '',
} = {}) {
  const activeVersion = String(activeVersionRaw || 'v1').trim();
  if (!KEY_VERSION_REGEX.test(activeVersion)) {
    throw new Error('DOCUMENT_ENCRYPTION_KEY_VERSION must match format v1, v2, etc.');
  }

  const keysByVersion = {};
  const activeKey = parseEncryptionKey(activeKeyRaw);
  if (activeKey) {
    keysByVersion[activeVersion] = activeKey;
  }

  if (typeof previousKeysRaw === 'string' && previousKeysRaw.trim()) {
    const entries = previousKeysRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const entry of entries) {
      const sepIndex = entry.indexOf(':');
      if (sepIndex <= 0) {
        throw new Error('DOCUMENT_ENCRYPTION_KEY_PREVIOUS entries must use "<version>:<key>" format.');
      }
      const version = entry.slice(0, sepIndex).trim();
      const rawKey = entry.slice(sepIndex + 1).trim();

      if (!KEY_VERSION_REGEX.test(version)) {
        throw new Error(`Invalid previous encryption key version "${version}".`);
      }
      if (Object.prototype.hasOwnProperty.call(keysByVersion, version)) {
        throw new Error(`Duplicate encryption key version "${version}" in keyring.`);
      }
      const parsed = parseEncryptionKey(rawKey);
      if (!parsed) {
        throw new Error(`Missing key material for encryption key version "${version}".`);
      }
      keysByVersion[version] = parsed;
    }
  }

  return {
    activeVersion,
    activeKey,
    keysByVersion,
  };
}

let keyring = { activeVersion: 'v1', activeKey: null, keysByVersion: {} };
try {
  keyring = buildEncryptionKeyring({
    activeKeyRaw: process.env.DOCUMENT_ENCRYPTION_KEY || '',
    activeVersionRaw: process.env.DOCUMENT_ENCRYPTION_KEY_VERSION || 'v1',
    previousKeysRaw: process.env.DOCUMENT_ENCRYPTION_KEY_PREVIOUS || '',
  });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

export const env = {
  port: Number(process.env.PORT) || 5050,
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  isProduction: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  allowMemoryDb: process.env.ALLOW_MEMORY_DB === 'true',
  pinataJwt: (process.env.PINATA_JWT || '').trim(),
  pinataGatewayUrl: (process.env.PINATA_GATEWAY_URL || '').trim().replace(/\/+$/, ''),
  documentEncryptionKey: keyring.activeKey,
  documentEncryptionKeyVersion: keyring.activeVersion,
  documentEncryptionKeys: keyring.keysByVersion,
};
