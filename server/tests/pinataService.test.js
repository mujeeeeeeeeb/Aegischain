import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-secret-key-must-be-at-least-32-characters-long';

const {
  PINATA_V3_UPLOAD_URL,
  PINATA_V3_FILES_PUBLIC_URL,
  PinataServiceError,
  isValidCid,
  resolveGatewayUrl,
  uploadEncryptedDocument,
  retrieveEncryptedDocument,
  unpinDocument,
} = await import('../services/pinataService.js');

const MOCK_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.mockSignatureValue';
const MOCK_GATEWAY = 'https://mock-gateway.mypinata.cloud';
const VALID_CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';
const VALID_CID_V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
const MOCK_FILE_ID = '01955555-aaaa-7bbb-8ccc-111122223333';
const SAMPLE_CIPHERTEXT = Buffer.from('deadbeefcafebabe0102030405060708', 'hex');

test('1. Successful v3 upload sends FormData with network=public, no manual Content-Type, and parses data.cid & data.id', async () => {
  let capturedUrl = null;
  let capturedInit = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(
      JSON.stringify({
        data: {
          id: MOCK_FILE_ID,
          cid: VALID_CID_V1,
          size: 128,
          created_at: '2026-12-01T17:00:00.000Z',
          network: 'public',
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const result = await uploadEncryptedDocument(
    {
      ciphertext: SAMPLE_CIPHERTEXT,
      filename: 'passport../scan.pdf',
      metadata: { documentType: 'passport' },
    },
    { jwt: MOCK_JWT, fetchImpl: mockFetch }
  );

  assert.equal(capturedUrl, PINATA_V3_UPLOAD_URL);
  assert.equal(capturedInit.method, 'POST');
  assert.equal(capturedInit.redirect, 'error');
  assert.equal(capturedInit.headers.Authorization, `Bearer ${MOCK_JWT}`);
  assert.equal(capturedInit.headers['Content-Type'], undefined);
  assert.ok(capturedInit.body instanceof FormData);
  assert.equal(capturedInit.body.get('network'), 'public');
  assert.ok(capturedInit.body.get('file') instanceof Blob);

  const uploadedName = capturedInit.body.get('name');
  assert.match(uploadedName, /^aegis-[0-9a-f-]{36}\.enc$/);
  assert.equal(uploadedName.includes('passport'), false);
  assert.equal(uploadedName.includes('scan.pdf'), false);
  assert.equal(
    capturedInit.body.get('keyvalues'),
    JSON.stringify({ app: 'aegischain', encrypted: 'true' })
  );

  assert.equal(result.cid, VALID_CID_V1);
  assert.equal(result.fileId, MOCK_FILE_ID);
  assert.equal(result.pinSize, 128);
  assert.equal(result.timestamp, '2026-12-01T17:00:00.000Z');
  assert.equal(result.filename, uploadedName);
});

test('2. CID extraction and validation handles CIDv0, CIDv1, and rejects malformed CIDs', async () => {
  assert.equal(isValidCid(VALID_CID_V0), true);
  assert.equal(isValidCid(VALID_CID_V1), true);
  assert.equal(isValidCid(''), false);
  assert.equal(isValidCid('not-a-valid-cid'), false);
  assert.equal(isValidCid('QmTooShort'), false);

  const v3Fetch = async () =>
    new Response(
      JSON.stringify({ data: { id: MOCK_FILE_ID, cid: VALID_CID_V0, size: 64 } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const res = await uploadEncryptedDocument(
    { ciphertext: SAMPLE_CIPHERTEXT },
    { jwt: MOCK_JWT, fetchImpl: v3Fetch }
  );
  assert.equal(res.cid, VALID_CID_V0);
  assert.equal(res.fileId, MOCK_FILE_ID);
});

test('3. Gateway retrieval fetches encrypted buffer from PINATA_GATEWAY_URL', async () => {
  let requestedUrl = null;
  const mockFetch = async (url) => {
    requestedUrl = url;
    return new Response(SAMPLE_CIPHERTEXT, { status: 200 });
  };

  const retrieved = await retrieveEncryptedDocument(VALID_CID_V1, {
    gatewayUrl: `${MOCK_GATEWAY}/`,
    fetchImpl: mockFetch,
  });

  assert.equal(requestedUrl, `${MOCK_GATEWAY}/ipfs/${VALID_CID_V1}`);
  assert.equal(Buffer.compare(retrieved, SAMPLE_CIPHERTEXT), 0);
});

test('4. Unpin performs v3 CID lookup and deletes only the exact matching file ID', async () => {
  const calls = [];
  const unrelatedId = 'unrelated-file-id-999';

  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });

    if (init.method === 'GET') {
      return new Response(
        JSON.stringify({
          data: {
            files: [
              { id: unrelatedId, cid: VALID_CID_V1 },
              { id: MOCK_FILE_ID, cid: VALID_CID_V0 },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (init.method === 'DELETE') {
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    }

    return new Response('Unexpected', { status: 500 });
  };

  const result = await unpinDocument(VALID_CID_V0, {
    jwt: MOCK_JWT,
    fetchImpl: mockFetch,
  });

  assert.equal(calls.length, 2);
  assert.equal(
    calls[0].url,
    `${PINATA_V3_FILES_PUBLIC_URL}?cid=${encodeURIComponent(VALID_CID_V0)}`
  );
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].auth, `Bearer ${MOCK_JWT}`);

  assert.equal(
    calls[1].url,
    `${PINATA_V3_FILES_PUBLIC_URL}/${encodeURIComponent(MOCK_FILE_ID)}`
  );
  assert.equal(calls[1].method, 'DELETE');
  assert.equal(calls[1].auth, `Bearer ${MOCK_JWT}`);
  assert.deepEqual(result, { unpinned: true, cid: VALID_CID_V0, fileId: MOCK_FILE_ID });
});

test('5. Missing file during v3 CID lookup throws 404 PINATA_FILE_NOT_FOUND without calling DELETE', async () => {
  let deleteCalled = false;

  const mockFetch = async (_url, init) => {
    if (init.method === 'DELETE') {
      deleteCalled = true;
    }
    return new Response(
      JSON.stringify({
        data: {
          files: [{ id: 'other-id', cid: VALID_CID_V1 }],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  await assert.rejects(
    () =>
      unpinDocument(VALID_CID_V0, {
        jwt: MOCK_JWT,
        fetchImpl: mockFetch,
      }),
    (err) =>
      err instanceof PinataServiceError &&
      err.code === 'PINATA_FILE_NOT_FOUND' &&
      err.status === 404
  );
  assert.equal(deleteCalled, false, 'Must never delete unrelated files');
});

test('6. Handles Pinata 401, 403, 500 responses and invalid JWT without leaking JWT', async () => {
  const secretLikeJwt = 'bad-secret-jwt-without-dots';

  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        { jwt: '', fetchImpl: async () => new Response('{}', { status: 200 }) }
      ),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_NOT_CONFIGURED'
  );

  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        { jwt: secretLikeJwt, fetchImpl: async () => new Response('{}', { status: 200 }) }
      ),
    (err) =>
      err instanceof PinataServiceError &&
      err.code === 'PINATA_INVALID_JWT' &&
      !err.message.includes(secretLikeJwt)
  );

  for (const httpStatus of [401, 403, 500]) {
    await assert.rejects(
      () =>
        uploadEncryptedDocument(
          { ciphertext: SAMPLE_CIPHERTEXT },
          {
            jwt: MOCK_JWT,
            fetchImpl: async () => new Response('Error', { status: httpStatus }),
          }
        ),
      (err) =>
        err instanceof PinataServiceError &&
        err.code === 'PINATA_UPLOAD_FAILED' &&
        !err.message.includes(MOCK_JWT)
    );
  }

  await assert.rejects(
    () =>
      unpinDocument(VALID_CID_V0, {
        jwt: MOCK_JWT,
        fetchImpl: async () => new Response('Forbidden', { status: 403 }),
      }),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_LOOKUP_FAILED'
  );

  await assert.rejects(
    () =>
      unpinDocument(VALID_CID_V0, {
        jwt: MOCK_JWT,
        fetchImpl: async (_url, init) => {
          if (init.method === 'GET') {
            return new Response(
              JSON.stringify({ data: { files: [{ id: MOCK_FILE_ID, cid: VALID_CID_V0 }] } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('Server Error', { status: 500 });
        },
      }),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_UNPIN_FAILED' && err.status === 500
  );
});

test('7. Gateway and upload timeouts abort stalled requests and throw PINATA_TIMEOUT', async () => {
  const slowFetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      });
    });

  await assert.rejects(
    () =>
      retrieveEncryptedDocument(VALID_CID_V1, {
        gatewayUrl: MOCK_GATEWAY,
        fetchImpl: slowFetch,
        timeoutMs: 25,
      }),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_TIMEOUT' && err.status === 504
  );

  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        {
          jwt: MOCK_JWT,
          fetchImpl: slowFetch,
          timeoutMs: 25,
        }
      ),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_TIMEOUT' && err.status === 504
  );
});

test('8. Malformed API responses and missing CIDs are rejected cleanly', async () => {
  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        {
          jwt: MOCK_JWT,
          fetchImpl: async () => new Response('not-json', { status: 200 }),
        }
      ),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_INVALID_RESPONSE'
  );

  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        {
          jwt: MOCK_JWT,
          fetchImpl: async () =>
            new Response(JSON.stringify({ data: { id: MOCK_FILE_ID } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        }
      ),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_MISSING_CID'
  );

  await assert.rejects(
    () =>
      unpinDocument(VALID_CID_V0, {
        jwt: MOCK_JWT,
        fetchImpl: async () =>
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_INVALID_RESPONSE'
  );
});

test('9. Network failure during upload throws PINATA_NETWORK_ERROR without exposing JWT', async () => {
  const networkFailFetch = async () => {
    const err = new Error(`connect ECONNREFUSED 127.0.0.1:443`);
    err.code = 'ECONNREFUSED';
    throw err;
  };

  await assert.rejects(
    () =>
      uploadEncryptedDocument(
        { ciphertext: SAMPLE_CIPHERTEXT },
        { jwt: MOCK_JWT, fetchImpl: networkFailFetch }
      ),
    (err) =>
      err instanceof PinataServiceError &&
      err.code === 'PINATA_NETWORK_ERROR' &&
      !err.message.includes(MOCK_JWT)
  );
});

test('10. Invalid CID during deletion throws INVALID_CID (400) without making any Pinata request', async () => {
  let fetchCalled = false;
  const spyFetch = async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  };

  await assert.rejects(
    () =>
      unpinDocument('invalid-cid', {
        jwt: MOCK_JWT,
        fetchImpl: spyFetch,
      }),
    (err) =>
      err instanceof PinataServiceError &&
      err.code === 'INVALID_CID' &&
      err.status === 400
  );
  assert.equal(fetchCalled, false, 'No Pinata API request should be made for an invalid CID');
});

test('11. Gateway transport security enforces HTTPS in production and blocks HTTP redirects', async () => {
  // HTTP allowed in local dev/test
  assert.equal(
    resolveGatewayUrl('http://localhost:8080/', { isProduction: false }),
    'http://localhost:8080'
  );

  // HTTP rejected in production
  assert.throws(
    () => resolveGatewayUrl('http://mock-gateway.mypinata.cloud', { isProduction: true }),
    (err) => err instanceof PinataServiceError && err.code === 'PINATA_INVALID_GATEWAY'
  );

  // HTTPS allowed in production
  assert.equal(
    resolveGatewayUrl('https://mock-gateway.mypinata.cloud/', { isProduction: true }),
    'https://mock-gateway.mypinata.cloud'
  );

  // Unexpected redirect rejected (redirect: 'error')
  let seenRedirectMode = null;
  const redirectRejectFetch = async (_url, init) => {
    seenRedirectMode = init.redirect;
    throw new TypeError('unexpected redirect');
  };

  await assert.rejects(
    () =>
      retrieveEncryptedDocument(VALID_CID_V1, {
        gatewayUrl: MOCK_GATEWAY,
        fetchImpl: redirectRejectFetch,
      }),
    (err) =>
      err instanceof PinataServiceError &&
      err.code === 'PINATA_REDIRECT_BLOCKED' &&
      err.status === 502
  );
  assert.equal(seenRedirectMode, 'error');
});

test('12. unpinDocument uses stored fileId first, falls back to CID lookup, and deletes duplicate CID records', async () => {
  // 1. Direct deletion using stored fileId skips GET lookup
  const directCalls = [];
  const directFetch = async (url, init) => {
    directCalls.push({ url, method: init.method });
    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  };

  const directRes = await unpinDocument(VALID_CID_V0, {
    jwt: MOCK_JWT,
    fileId: MOCK_FILE_ID,
    fetchImpl: directFetch,
  });
  assert.deepEqual(directCalls, [
    { url: `${PINATA_V3_FILES_PUBLIC_URL}/${encodeURIComponent(MOCK_FILE_ID)}`, method: 'DELETE' },
  ]);
  assert.deepEqual(directRes, { unpinned: true, cid: VALID_CID_V0, fileId: MOCK_FILE_ID });

  // 2. Fallback when stored fileId returns 404, deleting ALL duplicate CID records
  const dupCalls = [];
  const dupFetch = async (url, init) => {
    dupCalls.push({ url, method: init.method });
    if (init.method === 'DELETE' && url.endsWith('/stale-file-id')) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    if (init.method === 'GET') {
      return new Response(
        JSON.stringify({
          data: {
            files: [
              { id: 'dup-id-1', cid: VALID_CID_V0 },
              { id: 'unrelated-id', cid: VALID_CID_V1 },
              { id: 'dup-id-2', cid: VALID_CID_V0 },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (init.method === 'DELETE') {
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    }
    return new Response('Unexpected', { status: 500 });
  };

  const dupRes = await unpinDocument(VALID_CID_V0, {
    jwt: MOCK_JWT,
    fileId: 'stale-file-id',
    fetchImpl: dupFetch,
  });

  assert.deepEqual(dupCalls, [
    { url: `${PINATA_V3_FILES_PUBLIC_URL}/stale-file-id`, method: 'DELETE' },
    { url: `${PINATA_V3_FILES_PUBLIC_URL}?cid=${encodeURIComponent(VALID_CID_V0)}`, method: 'GET' },
    { url: `${PINATA_V3_FILES_PUBLIC_URL}/dup-id-1`, method: 'DELETE' },
    { url: `${PINATA_V3_FILES_PUBLIC_URL}/dup-id-2`, method: 'DELETE' },
  ]);
  assert.deepEqual(dupRes, { unpinned: true, cid: VALID_CID_V0, fileId: 'dup-id-1' });
});
