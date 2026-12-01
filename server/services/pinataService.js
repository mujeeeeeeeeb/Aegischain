import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const PINATA_V3_UPLOAD_URL = 'https://uploads.pinata.cloud/v3/files';
export const PINATA_V3_FILES_PUBLIC_URL = 'https://api.pinata.cloud/v3/files/public';
const DEFAULT_TIMEOUT_MS = 15000;

export class PinataServiceError extends Error {
  constructor(message, { status = 502, code = 'PINATA_ERROR' } = {}) {
    super(message);
    this.name = 'PinataServiceError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Validates IPFS CIDv0 (Qm...) or CIDv1 (bafy..., bafk..., etc.) format.
 */
export function isValidCid(cid) {
  if (typeof cid !== 'string') return false;
  const trimmed = cid.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  // CIDv0: 46-char Base58btc starting with Qm
  if (/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(trimmed)) return true;
  // CIDv1: multibase base32/base36/base58btc (typically starts with bafy/bafk/b/z)
  if (/^[a-zA-Z0-9]{32,128}$/.test(trimmed) && /^(b|z|f)/i.test(trimmed)) return true;
  return false;
}

/**
 * Validates and returns the Pinata JWT without ever exposing its value in errors.
 */
export function resolvePinataJwt(jwtOverride = null) {
  const candidate = (jwtOverride !== null && jwtOverride !== undefined ? jwtOverride : env.pinataJwt) || '';
  if (typeof candidate !== 'string') {
    throw new PinataServiceError('PINATA_JWT is not configured.', {
      status: 503,
      code: 'PINATA_NOT_CONFIGURED',
    });
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    throw new PinataServiceError('PINATA_JWT is not configured.', {
      status: 503,
      code: 'PINATA_NOT_CONFIGURED',
    });
  }
  // Standard JWT has 3 non-empty dot-separated segments and no whitespace.
  const segments = trimmed.split('.');
  if (/\s/.test(trimmed) || segments.length !== 3 || segments.some((s) => !s)) {
    throw new PinataServiceError('PINATA_JWT configuration is invalid.', {
      status: 500,
      code: 'PINATA_INVALID_JWT',
    });
  }
  return trimmed;
}

/**
 * Validates and normalizes the Pinata Gateway URL.
 * Requires HTTPS in production; allows HTTP/HTTPS in local development/testing.
 */
export function resolveGatewayUrl(gatewayOverride = null, { isProduction = env.isProduction } = {}) {
  const raw =
    (gatewayOverride !== null && gatewayOverride !== undefined
      ? gatewayOverride
      : env.pinataGatewayUrl) || '';
  const trimmed = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!trimmed) {
    throw new PinataServiceError('PINATA_GATEWAY_URL is not configured.', {
      status: 503,
      code: 'PINATA_NOT_CONFIGURED',
    });
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PinataServiceError('PINATA_GATEWAY_URL is not a valid URL.', {
      status: 500,
      code: 'PINATA_INVALID_GATEWAY',
    });
  }
  if (isProduction && parsed.protocol !== 'https:') {
    throw new PinataServiceError('PINATA_GATEWAY_URL must use https in production.', {
      status: 500,
      code: 'PINATA_INVALID_GATEWAY',
    });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new PinataServiceError('PINATA_GATEWAY_URL must use http or https.', {
      status: 500,
      code: 'PINATA_INVALID_GATEWAY',
    });
  }
  return trimmed;
}

/**
 * Generates an anonymized, filesystem-safe filename for encrypted IPFS objects.
 */
export function buildSafeEncryptedFilename(rawName = '') {
  const base = typeof rawName === 'string' ? rawName.trim() : '';
  const sanitized = base
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64);
  const stem = sanitized || `doc-${Date.now()}`;
  return stem.endsWith('.enc') ? stem : `${stem}.enc`;
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, redirect: 'error', signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new PinataServiceError(`Pinata request timed out after ${timeoutMs}ms.`, {
        status: 504,
        code: 'PINATA_TIMEOUT',
      });
    }
    if (/redirect/i.test(String(err?.message || ''))) {
      throw new PinataServiceError('Unexpected HTTP redirect from Pinata service.', {
        status: 502,
        code: 'PINATA_REDIRECT_BLOCKED',
      });
    }
    throw new PinataServiceError('Unable to reach Pinata service.', {
      status: 502,
      code: 'PINATA_NETWORK_ERROR',
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uploads an encrypted document Buffer to Pinata Files API v3 (public IPFS network).
 * Uses an opaque UUID filename and minimal non-identifying metadata.
 * Plaintext documents, original filenames, and document types must never be sent to Pinata.
 */
export async function uploadEncryptedDocument(
  { ciphertext },
  options = {}
) {
  if (!Buffer.isBuffer(ciphertext) || ciphertext.length === 0) {
    throw new PinataServiceError('Encrypted document buffer is required.', {
      status: 400,
      code: 'INVALID_CIPHERTEXT',
    });
  }

  const jwt = resolvePinataJwt(options.jwt);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const opaqueFilename = `aegis-${crypto.randomUUID()}.enc`;

  const formData = new FormData();
  const blob = new Blob([ciphertext], { type: 'application/octet-stream' });
  formData.append('file', blob, opaqueFilename);
  formData.append('network', 'public');
  formData.append('name', opaqueFilename);
  formData.append(
    'keyvalues',
    JSON.stringify({
      app: 'aegischain',
      encrypted: 'true',
    })
  );

  const response = await fetchWithTimeout(
    fetchImpl,
    PINATA_V3_UPLOAD_URL,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
      body: formData,
    },
    timeoutMs
  );

  if (!response.ok) {
    throw new PinataServiceError(`Pinata upload failed with HTTP ${response.status}.`, {
      status: response.status === 401 || response.status === 403 ? 502 : response.status,
      code: 'PINATA_UPLOAD_FAILED',
    });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    throw new PinataServiceError('Pinata upload returned an invalid JSON response.', {
      status: 502,
      code: 'PINATA_INVALID_RESPONSE',
    });
  }

  const fileData = payload?.data;
  const cid = fileData?.cid || '';
  const fileId = typeof fileData?.id === 'string' && fileData.id.trim() ? fileData.id.trim() : null;

  if (!isValidCid(cid)) {
    throw new PinataServiceError('Pinata upload response did not include a valid IPFS CID.', {
      status: 502,
      code: 'PINATA_MISSING_CID',
    });
  }

  return {
    cid: cid.trim(),
    fileId,
    pinSize: Number(fileData?.size ?? ciphertext.length),
    timestamp: fileData?.created_at || new Date().toISOString(),
    filename: opaqueFilename,
  };
}

/**
 * Retrieves an encrypted document Buffer from the configured Pinata gateway by CID.
 */
export async function retrieveEncryptedDocument(cid, options = {}) {
  if (!isValidCid(cid)) {
    throw new PinataServiceError('A valid IPFS CID is required.', {
      status: 400,
      code: 'INVALID_CID',
    });
  }

  const gatewayUrl = resolveGatewayUrl(options.gatewayUrl, {
    isProduction: options.isProduction,
  });
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const url = `${gatewayUrl}/ipfs/${cid.trim()}`;

  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { method: 'GET' },
    timeoutMs
  );

  if (!response.ok) {
    throw new PinataServiceError(`Pinata gateway retrieval failed with HTTP ${response.status}.`, {
      status: response.status === 404 ? 404 : 502,
      code: 'PINATA_GATEWAY_FAILED',
    });
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length === 0) {
    throw new PinataServiceError('Pinata gateway returned an empty document.', {
      status: 502,
      code: 'PINATA_EMPTY_RESPONSE',
    });
  }

  return buffer;
}

/**
 * Deletes a Pinata v3 public file by its stored file ID when available, or
 * falls back to looking up all Pinata v3 public file IDs for the CID and deleting all of them.
 */
export async function unpinDocument(cid, options = {}) {
  if (!isValidCid(cid)) {
    throw new PinataServiceError('A valid IPFS CID is required to unpin.', {
      status: 400,
      code: 'INVALID_CID',
    });
  }

  const normalizedCid = cid.trim();
  const jwt = resolvePinataJwt(options.jwt);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;

  const deleteByFileId = async (targetFileId) => {
    const deleteUrl = `${PINATA_V3_FILES_PUBLIC_URL}/${encodeURIComponent(targetFileId)}`;
    const deleteResponse = await fetchWithTimeout(
      fetchImpl,
      deleteUrl,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${jwt}`,
        },
      },
      timeoutMs
    );

    if (deleteResponse.ok) {
      return { ok: true, notFound: false };
    }

    if (deleteResponse.status === 404) {
      return { ok: false, notFound: true };
    }

    throw new PinataServiceError(`Pinata unpin failed with HTTP ${deleteResponse.status}.`, {
      status:
        deleteResponse.status === 401 || deleteResponse.status === 403
          ? 502
          : deleteResponse.status,
      code: 'PINATA_UNPIN_FAILED',
    });
  };

  // Step 1: Prefer deleting directly using the stored Pinata file ID when available.
  const storedFileId =
    typeof options.fileId === 'string' && options.fileId.trim() ? options.fileId.trim() : null;

  if (storedFileId) {
    const directDelete = await deleteByFileId(storedFileId);
    if (directDelete.ok) {
      return {
        unpinned: true,
        cid: normalizedCid,
        fileId: storedFileId,
      };
    }
    // If storedFileId returned 404, fall through to CID lookup in case the file ID changed or duplicates exist.
  }

  // Step 2: Fallback CID lookup (for legacy documents without pinataFileId, or stale fileId).
  const lookupUrl = `${PINATA_V3_FILES_PUBLIC_URL}?cid=${encodeURIComponent(normalizedCid)}`;
  const lookupResponse = await fetchWithTimeout(
    fetchImpl,
    lookupUrl,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
    timeoutMs
  );

  if (!lookupResponse.ok) {
    throw new PinataServiceError(`Pinata CID lookup failed with HTTP ${lookupResponse.status}.`, {
      status: lookupResponse.status === 401 || lookupResponse.status === 403 ? 502 : lookupResponse.status,
      code: 'PINATA_LOOKUP_FAILED',
    });
  }

  let lookupPayload = null;
  try {
    lookupPayload = await lookupResponse.json();
  } catch {
    throw new PinataServiceError('Pinata CID lookup returned an invalid JSON response.', {
      status: 502,
      code: 'PINATA_INVALID_RESPONSE',
    });
  }

  const files = lookupPayload?.data?.files;
  if (!Array.isArray(files)) {
    throw new PinataServiceError('Pinata CID lookup response is missing files array.', {
      status: 502,
      code: 'PINATA_INVALID_RESPONSE',
    });
  }

  const matchedFiles = files.filter(
    (entry) =>
      typeof entry?.cid === 'string' &&
      entry.cid.trim() === normalizedCid &&
      typeof entry?.id === 'string' &&
      entry.id.trim().length > 0
  );

  if (matchedFiles.length === 0) {
    throw new PinataServiceError('Pinata file not found for the specified CID.', {
      status: 404,
      code: 'PINATA_FILE_NOT_FOUND',
    });
  }

  // Step 3: Delete all matching Pinata file records for this CID.
  const deletedFileIds = [];
  for (const entry of matchedFiles) {
    const fileId = entry.id.trim();
    const result = await deleteByFileId(fileId);
    if (!result.ok && result.notFound) {
      throw new PinataServiceError('Pinata unpin failed with HTTP 404.', {
        status: 404,
        code: 'PINATA_UNPIN_FAILED',
      });
    }
    deletedFileIds.push(fileId);
  }

  return {
    unpinned: true,
    cid: normalizedCid,
    fileId: deletedFileIds[0],
  };
}
