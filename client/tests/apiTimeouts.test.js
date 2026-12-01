import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  ApiClientError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  request,
  requestBlob,
  setUnauthorizedHandler,
  tokenStore,
  uploadWithProgress,
} from '../src/services/api.js';

describe('API Client Request Timeouts & Cleanup', () => {
  let originalFetch;
  let originalXhr;
  let originalSessionStorage;
  let storageMap;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalXhr = globalThis.XMLHttpRequest;
    originalSessionStorage = globalThis.sessionStorage;
    storageMap = new Map();
    globalThis.sessionStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    };
    tokenStore.set('mock-jwt');
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.XMLHttpRequest = originalXhr;
    globalThis.sessionStorage = originalSessionStorage;
    setUnauthorizedHandler(null);
  });

  it('1. JSON request() aborts stalled fetch and throws ApiClientError with code TIMEOUT', async () => {
    assert.equal(DEFAULT_REQUEST_TIMEOUT_MS, 30_000);
    let aborted = false;

    globalThis.fetch = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    await assert.rejects(
      () => request('/auth/me', { auth: true, timeoutMs: 25 }),
      (err) => err instanceof ApiClientError && err.code === 'TIMEOUT'
    );
    assert.equal(aborted, true);
  });

  it('2. Blob requestBlob() aborts stalled fetch and throws ApiClientError with code TIMEOUT', async () => {
    let aborted = false;

    globalThis.fetch = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    await assert.rejects(
      () => requestBlob('/documents/123/download', { auth: true, timeoutMs: 25 }),
      (err) => err instanceof ApiClientError && err.code === 'TIMEOUT'
    );
    assert.equal(aborted, true);
  });

  it('3. uploadWithProgress() sets 60s default timeout, handles xhr.ontimeout, and cleans up handlers', async () => {
    assert.equal(DEFAULT_UPLOAD_TIMEOUT_MS, 60_000);
    let lastXhr = null;

    class MockXHR {
      constructor() {
        this.upload = {};
        this.headers = {};
        this.timeout = 0;
        lastXhr = this;
      }
      open(method, url) {
        this.method = method;
        this.url = url;
      }
      setRequestHeader(k, v) {
        this.headers[k] = v;
      }
      send() {
        setTimeout(() => {
          if (typeof this.ontimeout === 'function') this.ontimeout();
          // Subsequent duplicate event must be ignored after cleanup
          if (typeof this.onload === 'function') this.onload();
        }, 15);
      }
    }

    globalThis.XMLHttpRequest = MockXHR;
    const formData = new FormData();
    formData.append('documentType', 'passport');

    await assert.rejects(
      () => uploadWithProgress('/documents/upload', formData, { auth: true }),
      (err) => err instanceof ApiClientError && err.code === 'TIMEOUT'
    );

    assert.equal(lastXhr.timeout, 60_000);
    assert.equal(lastXhr.headers.Authorization, 'Bearer mock-jwt');
    assert.equal(lastXhr.onload, null);
    assert.equal(lastXhr.onerror, null);
    assert.equal(lastXhr.ontimeout, null);
    assert.equal(lastXhr.onabort, null);
    assert.equal(lastXhr.upload.onprogress, null);
  });

  it('4. Successful requests and upload progress callbacks work cleanly with timeout support', async () => {
    globalThis.fetch = async (url, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      if (url === '/api/auth/me') {
        return new Response(JSON.stringify({ user: { role: 'user' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(new Blob(['pdf-bytes'], { type: 'application/pdf' }), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="ok.pdf"',
        },
      });
    };

    const meRes = await request('/auth/me', { auth: true });
    assert.equal(meRes.user.role, 'user');

    const blobRes = await requestBlob('/documents/1/download', { auth: true });
    assert.equal(blobRes.filename, 'ok.pdf');
    assert.equal(await blobRes.blob.text(), 'pdf-bytes');

    const progressValues = [];
    let lastXhr = null;
    class SuccessXHR {
      constructor() {
        this.upload = {};
        this.headers = {};
        lastXhr = this;
      }
      open() {}
      setRequestHeader() {}
      send() {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
        this.status = 201;
        this.responseText = JSON.stringify({ document: { id: 'doc1' } });
        this.onload?.();
      }
    }

    globalThis.XMLHttpRequest = SuccessXHR;
    const uploadRes = await uploadWithProgress('/documents/upload', new FormData(), {
      auth: true,
      onProgress: (pct) => progressValues.push(pct),
    });

    assert.equal(uploadRes.document.id, 'doc1');
    assert.deepEqual(progressValues, [50, 100]);
    assert.equal(lastXhr.onload, null);
    assert.equal(lastXhr.upload.onprogress, null);
  });

  it('5. Existing HTTP error handling and 401 unauthorizedHandler remain unchanged', async () => {
    let unauthorizedCalled = 0;
    setUnauthorizedHandler(() => {
      unauthorizedCalled += 1;
    });

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'Invalid token.' } }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );

    await assert.rejects(
      () => request('/auth/me', { auth: true }),
      (err) => err instanceof ApiClientError && err.status === 401 && err.code === 'INVALID_TOKEN'
    );
    assert.equal(unauthorizedCalled, 1);
  });
});
