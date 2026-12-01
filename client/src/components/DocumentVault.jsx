import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DOCUMENT_TYPE_OPTIONS,
  documentService,
  formatFileSize,
  triggerBrowserDownload,
  validateDocumentFile,
} from '../services/documentService.js';
import Alert from './Alert.jsx';
import Button from './Button.jsx';
import CopyButton from './CopyButton.jsx';

const TYPE_LABELS = Object.fromEntries(
  DOCUMENT_TYPE_OPTIONS.map((opt) => [opt.value, opt.label])
);

export default function DocumentVault() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusAlert, setStatusAlert] = useState(null);

  // Upload form state
  const [documentType, setDocumentType] = useState('passport');
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef(null);

  // Per-row action state
  const [verifyingId, setVerifyingId] = useState(null);
  const [verifyResults, setVerifyResults] = useState({});
  const [downloadingId, setDownloadingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await documentService.getMyDocuments();
      setDocuments(data.documents || []);
    } catch (err) {
      setError(err.message || 'Failed to load your encrypted documents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  function handleFileChange(e) {
    const file = e.target.files?.[0] || null;
    setSelectedFile(file);
    setStatusAlert(null);
  }

  async function handleUpload(e) {
    e.preventDefault();
    setStatusAlert(null);

    const validationError = validateDocumentFile(selectedFile);
    if (validationError) {
      setStatusAlert({ type: 'error', title: 'Invalid File', message: validationError });
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    try {
      const result = await documentService.uploadDocument(selectedFile, documentType, {
        onProgress: (pct) => setUploadProgress(pct),
      });
      setStatusAlert({
        type: 'success',
        title: 'Document Encrypted & Stored',
        message: `${result.document.originalName} was encrypted with AES-256-GCM and pinned to IPFS (${result.document.cid}).`,
      });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await fetchDocuments();
    } catch (err) {
      setStatusAlert({
        type: 'error',
        title: 'Upload Failed',
        message: err.message || 'Could not upload encrypted document.',
      });
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  async function handleVerify(doc) {
    setVerifyingId(doc.id);
    setStatusAlert(null);
    try {
      const res = await documentService.verifyDocument(doc.id);
      const nextStatus = res.verificationStatus || 'verified';
      setDocuments((prev) =>
        prev.map((item) =>
          item.id === doc.id ? { ...item, verificationStatus: nextStatus } : item
        )
      );
      setVerifyResults((prev) => ({
        ...prev,
        [doc.id]: {
          intact: true,
          label: 'INTACT',
          message: `SHA-256 & AES-GCM verified at ${new Date(res.verifiedAt).toLocaleTimeString()}`,
        },
      }));
      setStatusAlert({
        type: 'success',
        title: 'Integrity Verified',
        message: `${doc.originalName} matches its stored cryptographic SHA-256 hash and GCM tag.`,
      });
    } catch (err) {
      if (err?.code === 'INTEGRITY_VERIFICATION_FAILED') {
        setDocuments((prev) =>
          prev.map((item) =>
            item.id === doc.id ? { ...item, verificationStatus: 'rejected' } : item
          )
        );
      }
      setVerifyResults((prev) => ({
        ...prev,
        [doc.id]: {
          intact: false,
          label: 'INTEGRITY FAILED',
          message: err.message || 'Tampering detected or document unreachable.',
        },
      }));
      setStatusAlert({
        type: 'error',
        title: 'Integrity Verification Failed',
        message: err.message || 'Document integrity check failed.',
      });
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDownload(doc) {
    setDownloadingId(doc.id);
    setStatusAlert(null);
    try {
      const { blob, filename } = await documentService.downloadDocument(doc.id);
      triggerBrowserDownload(blob, filename || doc.originalName);
      setStatusAlert({
        type: 'success',
        title: 'Download Complete',
        message: `${doc.originalName} decrypted and verified before download.`,
      });
    } catch (err) {
      setStatusAlert({
        type: 'error',
        title: 'Download Failed',
        message: err.message || 'Could not retrieve or decrypt document.',
      });
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleConfirmDelete(doc) {
    setDeletingId(doc.id);
    setStatusAlert(null);
    try {
      const res = await documentService.deleteDocument(doc.id);
      setConfirmDeleteId(null);
      setStatusAlert({
        type: res?.unpinned ? 'success' : 'warning',
        title: res?.unpinned ? 'Document Deleted' : 'Deletion Status Unconfirmed',
        message:
          res?.message ||
          (res?.unpinned
            ? `${doc.originalName} was unpinned from Pinata and removed from your vault.`
            : `${doc.originalName} was removed, but Pinata unpin confirmation was not received.`),
      });
      await fetchDocuments();
    } catch (err) {
      setStatusAlert({
        type: 'error',
        title: 'Delete Failed',
        message: err.message || 'Could not delete document.',
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="card card--lg rbac-card" aria-labelledby="vault-heading">
      <div className="rbac-card__head">
        <div>
          <span className="badge badge--yellow">IPFS + AES-256-GCM</span>
          <h2 id="vault-heading">ENCRYPTED DOCUMENT VAULT</h2>
          <p className="muted">
            Files are encrypted on the AegisChain server with a unique AES-256-GCM key before being
            pinned to IPFS via Pinata. Plaintext documents and encryption keys are never stored on-chain.
          </p>
        </div>
        <Button type="button" variant="white" size="sm" onClick={fetchDocuments} disabled={loading}>
          {loading ? 'REFRESHING…' : 'REFRESH'}
        </Button>
      </div>

      {statusAlert && (
        <Alert type={statusAlert.type} title={statusAlert.title}>
          {statusAlert.message}
        </Alert>
      )}
      {error && <Alert type="error" title="Vault Error">{error}</Alert>}

      {/* ── Upload Form ────────────────────────────────────────────────────── */}
      <form className="vault-upload" onSubmit={handleUpload}>
        <div className="vault-upload__fields">
          <div className="vault-field">
            <label className="label" htmlFor="vault-doc-type">Document Type</label>
            <select
              id="vault-doc-type"
              className="rbac-select"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              disabled={uploading}
            >
              {DOCUMENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div className="vault-field vault-field--file">
            <label className="label" htmlFor="vault-file-input">
              Select File (PDF, PNG, JPEG, WEBP — max 5 MB)
            </label>
            <input
              ref={fileInputRef}
              id="vault-file-input"
              type="file"
              className="vault-file-input"
              accept=".pdf,.png,.jpeg,.jpg,.webp,application/pdf,image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              disabled={uploading}
            />
          </div>

          <div className="vault-upload__submit">
            <Button type="submit" variant="yellow" size="sm" disabled={uploading || !selectedFile}>
              {uploading ? `ENCRYPTING & UPLOADING (${uploadProgress}%)…` : 'ENCRYPT & UPLOAD TO IPFS'}
            </Button>
          </div>
        </div>

        {uploading && (
          <div className="vault-progress" role="progressbar" aria-valuenow={uploadProgress} aria-valuemin={0} aria-valuemax={100}>
            <div className="vault-progress__bar" style={{ width: `${uploadProgress}%` }} />
          </div>
        )}
      </form>

      {/* ── Document List ──────────────────────────────────────────────────── */}
      {loading ? (
        <div className="rbac-empty" role="status">LOADING ENCRYPTED DOCUMENTS…</div>
      ) : documents.length === 0 ? (
        <div className="rbac-empty">No documents uploaded yet. Upload an identity document above.</div>
      ) : (
        <div className="rbac-table-wrap">
          <table className="rbac-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Size</th>
                <th>Uploaded</th>
                <th>IPFS CID</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((doc) => {
                const verifyInfo = verifyResults[doc.id];
                const isVerifying = verifyingId === doc.id;
                const isDownloading = downloadingId === doc.id;
                const isConfirming = confirmDeleteId === doc.id;
                const isDeleting = deletingId === doc.id;

                return (
                  <tr key={doc.id}>
                    <td>
                      <strong>{doc.originalName}</strong>
                    </td>
                    <td>{TYPE_LABELS[doc.documentType] || doc.documentType}</td>
                    <td>{formatFileSize(doc.sizeBytes)}</td>
                    <td>{new Date(doc.uploadedAt).toLocaleDateString()}</td>
                    <td>
                      <div className="vault-cid-cell">
                        <code className="rbac-mono wrap">{doc.cid}</code>
                        <CopyButton value={doc.cid} label="Copy CID" />
                      </div>
                    </td>
                    <td>
                      <div className="rbac-verify-cell">
                        <span className={`pill ${doc.verificationStatus === 'verified' ? '' : 'pill--white'}`}>
                          {String(doc.verificationStatus || 'pending').toUpperCase()}
                        </span>
                        {verifyInfo && (
                          <>
                            <span className={`pill ${verifyInfo.intact ? '' : 'pill--white'}`}>
                              {verifyInfo.label}
                            </span>
                            <span className="muted rbac-sub">{verifyInfo.message}</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="rbac-role-actions">
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          onClick={() => handleVerify(doc)}
                          disabled={isVerifying || isDeleting}
                        >
                          {isVerifying ? 'VERIFYING…' : 'VERIFY'}
                        </Button>
                        <Button
                          type="button"
                          variant="yellow"
                          size="sm"
                          onClick={() => handleDownload(doc)}
                          disabled={isDownloading || isDeleting}
                        >
                          {isDownloading ? 'DECRYPTING…' : 'DOWNLOAD'}
                        </Button>
                        {isConfirming ? (
                          <div className="rbac-confirm-bar">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleConfirmDelete(doc)}
                              disabled={isDeleting}
                            >
                              {isDeleting ? 'DELETING…' : 'CONFIRM DELETE'}
                            </Button>
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                            >
                              CANCEL
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            disabled={isDeleting}
                          >
                            DELETE
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
