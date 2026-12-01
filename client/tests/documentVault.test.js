import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import ReactDOMServer from 'react-dom/server';

import { tokenStore } from '../src/services/api.js';
import {
  documentService,
  formatFileSize,
  MAX_DOCUMENT_SIZE_BYTES,
  validateDocumentFile,
} from '../src/services/documentService.js';
import DocumentVault from '../src/components/DocumentVault.jsx';
import IdentityDirectory from '../src/components/IdentityDirectory.jsx';
import { getTabsForRole } from '../src/pages/Dashboard.jsx';

describe('Frontend Document Vault & Service Tests', () => {
  let originalFetch;
  let originalSessionStorage;
  let storageMap;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalSessionStorage = globalThis.sessionStorage;
    storageMap = new Map();
    globalThis.sessionStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    };
    tokenStore.set('mock-jwt-token');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.sessionStorage = originalSessionStorage;
  });

  it('1. validateDocumentFile() accepts valid types <= 5MB and rejects invalid/empty/oversized files', () => {
    assert.equal(validateDocumentFile(null), 'Select a document file to upload.');
    assert.equal(validateDocumentFile({ size: 0, type: 'application/pdf' }), 'Selected file is empty.');
    assert.equal(
      validateDocumentFile({ size: MAX_DOCUMENT_SIZE_BYTES + 1, type: 'application/pdf' }),
      'File size exceeds the 5 MB maximum limit.'
    );
    assert.equal(
      validateDocumentFile({ size: 1024, type: 'text/plain' }),
      'Unsupported file format. Allowed formats: PDF, PNG, JPEG, WEBP.'
    );

    for (const mime of ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']) {
      assert.equal(validateDocumentFile({ size: 2048, type: mime }), null);
    }

    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(2048), '2.0 KB');
  });

  it('2. documentService.uploadDocument() uses FormData without forcing application/json Content-Type', async () => {
    let capturedUrl = null;
    let capturedInit = null;

    globalThis.fetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(
        JSON.stringify({
          message: 'Uploaded',
          document: { id: 'doc1', cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const file = new Blob(['%PDF-1.4 synthetic'], { type: 'application/pdf' });
    const res = await documentService.uploadDocument(file, 'passport');

    assert.equal(capturedUrl, '/api/documents/upload');
    assert.equal(capturedInit.method, 'POST');
    assert.equal(capturedInit.headers.Authorization, 'Bearer mock-jwt-token');
    assert.equal(capturedInit.headers['Content-Type'], undefined, 'Must not force JSON Content-Type for FormData');
    assert.ok(capturedInit.body instanceof FormData);
    assert.equal(res.document.id, 'doc1');
  });

  it('3. documentService handles listing, integrity verification, download, and error states', async () => {
    // Listing
    globalThis.fetch = async (url) => {
      if (url === '/api/documents/mine') {
        return new Response(JSON.stringify({ documents: [{ id: 'doc1', originalName: 'id.pdf' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/documents/doc1/verify') {
        return new Response(
          JSON.stringify({
            verified: true,
            integrityStatus: 'INTACT',
            verificationStatus: 'verified',
            cid: 'bafy123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/documents/doc1/download') {
        return new Response(new Blob(['decrypted-pdf'], { type: 'application/pdf' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="my-id.pdf"',
          },
        });
      }
      if (url === '/api/documents/tampered/verify') {
        return new Response(
          JSON.stringify({
            error: { code: 'INTEGRITY_VERIFICATION_FAILED', message: 'Document integrity verification failed.' },
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const listRes = await documentService.getMyDocuments();
    assert.equal(listRes.documents.length, 1);

    const verifyRes = await documentService.verifyDocument('doc1');
    assert.equal(verifyRes.verified, true);
    assert.equal(verifyRes.integrityStatus, 'INTACT');
    assert.equal(verifyRes.verificationStatus, 'verified');

    const downloadRes = await documentService.downloadDocument('doc1');
    assert.equal(downloadRes.filename, 'my-id.pdf');
    assert.equal(downloadRes.contentType, 'application/pdf');
    assert.equal(await downloadRes.blob.text(), 'decrypted-pdf');

    await assert.rejects(
      () => documentService.verifyDocument('tampered'),
      (err) => err.status === 422 && err.code === 'INTEGRITY_VERIFICATION_FAILED'
    );
  });

  it('4. documentService.deleteDocument() issues DELETE request and surfaces unpinned status and errors', async () => {
    let methodUsed = null;
    let urlUsed = null;

    globalThis.fetch = async (url, init) => {
      urlUsed = url;
      methodUsed = init.method;
      if (url === '/api/documents/doc1') {
        return new Response(
          JSON.stringify({
            message: 'Document unpinned from Pinata and deleted.',
            id: 'doc1',
            unpinned: true,
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      return new Response(
        JSON.stringify({
          error: {
            code: 'PINATA_FILE_NOT_FOUND',
            message: 'Pinata file not found for the specified CID.',
          },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await documentService.deleteDocument('doc1');
    assert.equal(urlUsed, '/api/documents/doc1');
    assert.equal(methodUsed, 'DELETE');
    assert.equal(res.id, 'doc1');
    assert.equal(res.unpinned, true);
    assert.equal(res.message, 'Document unpinned from Pinata and deleted.');

    await assert.rejects(
      () => documentService.deleteDocument('missing-on-pinata'),
      (err) => err.status === 404 && err.code === 'PINATA_FILE_NOT_FOUND'
    );
  });

  it('5. Dashboard role-based tabs and DocumentVault / IdentityDirectory render securely', () => {
    const userTabs = getTabsForRole('user').map((t) => t.id);
    assert.deepEqual(userTabs, ['identity', 'documents']);

    const verifierTabs = getTabsForRole('verifier').map((t) => t.id);
    assert.deepEqual(verifierTabs, ['identity', 'directory']);

    const adminTabs = getTabsForRole('admin').map((t) => t.id);
    assert.deepEqual(adminTabs, ['identity', 'users', 'directory']);

    const vaultHtml = ReactDOMServer.renderToString(React.createElement(DocumentVault));
    assert.ok(vaultHtml.includes('ENCRYPTED DOCUMENT VAULT'));
    assert.ok(vaultHtml.includes('AES-256-GCM'));
    assert.ok(vaultHtml.includes('ENCRYPT &amp; UPLOAD TO IPFS'));

    const dirVerifierHtml = ReactDOMServer.renderToString(
      React.createElement(IdentityDirectory, { userRole: 'verifier' })
    );
    assert.ok(dirVerifierHtml.includes('IDENTITY DIRECTORY'));
  });

  it('6. DocumentVault and IdentityDirectory only claim unpinned when backend confirms unpinned: true', async () => {
    const fs = await import('node:fs');
    const vaultSource = fs.readFileSync(
      new URL('../src/components/DocumentVault.jsx', import.meta.url),
      'utf8'
    );
    const dirSource = fs.readFileSync(
      new URL('../src/components/IdentityDirectory.jsx', import.meta.url),
      'utf8'
    );

    for (const src of [vaultSource, dirSource]) {
      assert.ok(src.includes('res?.unpinned'), 'UI must check res?.unpinned before claiming Pinata unpinning');
      assert.ok(src.includes('Deletion Status Unconfirmed'), 'UI must warn if unpinned confirmation is missing');
      assert.ok(src.includes("title: 'Delete Failed'"), 'UI must surface Delete Failed alert on API errors');
    }
  });
});
