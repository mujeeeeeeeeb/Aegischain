import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminService } from '../services/adminService.js';
import {
  IDENTITY_REGISTRY_ADDRESS,
  getWalletState,
  isMetaMaskAvailable,
  parseBlockchainError,
  verifyLinkedIdentityOnChain,
} from '../services/blockchainService.js';
import {
  documentService,
  formatFileSize,
  triggerBrowserDownload,
} from '../services/documentService.js';
import Alert from './Alert.jsx';
import Button from './Button.jsx';
import CopyButton from './CopyButton.jsx';
import RoleBadge from './RoleBadge.jsx';

const PAGE_LIMIT = 10;

const STATUS_LABELS = {
  VERIFIED: 'VERIFIED',
  COMMITMENT_MISMATCH: 'COMMITMENT MISMATCH',
  NOT_REGISTERED: 'NOT REGISTERED',
  REVOKED: 'REVOKED',
  WALLET_NOT_LINKED: 'WALLET NOT LINKED',
};

export default function IdentityDirectory({ userRole = 'verifier' }) {
  const [identities, setIdentities] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Stores verification results keyed by identityId
  const [verifyingId, setVerifyingId] = useState(null);
  const [verifyResults, setVerifyResults] = useState({});
  const [verifyError, setVerifyError] = useState('');

  // Stores inspected user's documents
  const [inspectedUser, setInspectedUser] = useState(null);
  const [userDocs, setUserDocs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsAlert, setDocsAlert] = useState(null);
  const [docVerifyResults, setDocVerifyResults] = useState({});
  const [docActionId, setDocActionId] = useState(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState(null);

  const fetchIdentities = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const data = await adminService.listIdentities({ page, limit: PAGE_LIMIT });
      setIdentities(data.identities || []);
      setPagination(data.pagination || { page, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
    } catch (err) {
      setError(err.message || 'Failed to load identity directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIdentities(1);
  }, [fetchIdentities]);

  const filteredIdentities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return identities;
    return identities.filter(
      (item) =>
        item.name?.toLowerCase().includes(q) ||
        item.identityId?.toLowerCase().includes(q) ||
        item.walletAddress?.toLowerCase().includes(q)
    );
  }, [identities, search]);

  async function handleInspectIdentity(identity) {
    setVerifyError('');
    setVerifyingId(identity.identityId);

    try {
      // Wallet-not-linked can be evaluated immediately without an RPC provider
      if (!identity.walletAddress) {
        const result = await verifyLinkedIdentityOnChain({
          identityId: identity.identityId,
          walletAddress: null,
        });
        setVerifyResults((prev) => ({ ...prev, [identity.identityId]: result }));
        return;
      }

      if (!isMetaMaskAvailable()) {
        throw new Error('MetaMask was not detected. Install or unlock MetaMask on Ethereum Sepolia to run read-only verification.');
      }

      const walletState = await getWalletState();
      if (!walletState) {
        throw new Error('Connect MetaMask in the My Identity tab to provide a Sepolia RPC connection for read-only verification.');
      }
      if (!walletState.isSepolia) {
        throw new Error('Switch MetaMask to Ethereum Sepolia (Chain ID 11155111) before verifying on-chain identities.');
      }

      const { expectedCommitment } = await adminService.getExpectedCommitment(identity.identityId);

      const verifiedResult = await verifyLinkedIdentityOnChain({
        identityId: identity.identityId,
        walletAddress: identity.walletAddress,
        expectedCommitmentOverride: expectedCommitment,
      });
      setVerifyResults((prev) => ({ ...prev, [identity.identityId]: verifiedResult }));
    } catch (err) {
      setVerifyError(parseBlockchainError(err));
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleLoadUserDocuments(identity) {
    setInspectedUser(identity);
    setDocsLoading(true);
    setDocsAlert(null);
    setConfirmDeleteDocId(null);
    try {
      const data = await documentService.getUserDocuments(identity.identityId);
      setUserDocs(data.documents || []);
    } catch (err) {
      setUserDocs([]);
      setDocsAlert({
        type: 'error',
        title: 'Document Inspection Error',
        message: err.message || 'Could not load documents for this identity.',
      });
    } finally {
      setDocsLoading(false);
    }
  }

  async function handleVerifyUserDoc(doc) {
    setDocActionId(doc.id);
    setDocsAlert(null);
    try {
      const res = await documentService.verifyDocument(doc.id);
      const nextStatus = res.verificationStatus || 'verified';
      setUserDocs((prev) =>
        prev.map((item) =>
          item.id === doc.id ? { ...item, verificationStatus: nextStatus } : item
        )
      );
      setDocVerifyResults((prev) => ({
        ...prev,
        [doc.id]: {
          intact: true,
          label: 'INTACT',
          message: `Verified at ${new Date(res.verifiedAt).toLocaleTimeString()}`,
        },
      }));
      setDocsAlert({
        type: 'success',
        title: 'Integrity Verified',
        message: `${doc.originalName} matches its stored SHA-256 hash and GCM tag.`,
      });
    } catch (err) {
      if (err?.code === 'INTEGRITY_VERIFICATION_FAILED') {
        setUserDocs((prev) =>
          prev.map((item) =>
            item.id === doc.id ? { ...item, verificationStatus: 'rejected' } : item
          )
        );
      }
      setDocVerifyResults((prev) => ({
        ...prev,
        [doc.id]: {
          intact: false,
          label: 'INTEGRITY FAILED',
          message: err.message || 'Verification failed.',
        },
      }));
      setDocsAlert({
        type: 'error',
        title: 'Integrity Verification Failed',
        message: err.message || 'Document integrity check failed.',
      });
    } finally {
      setDocActionId(null);
    }
  }

  async function handleDownloadUserDoc(doc) {
    setDocActionId(doc.id);
    setDocsAlert(null);
    try {
      const { blob, filename } = await documentService.downloadDocument(doc.id);
      triggerBrowserDownload(blob, filename || doc.originalName);
    } catch (err) {
      setDocsAlert({
        type: 'error',
        title: 'Download Failed',
        message: err.message || 'Could not download document.',
      });
    } finally {
      setDocActionId(null);
    }
  }

  async function handleDeleteUserDoc(doc) {
    if (userRole !== 'admin') return;
    setDocActionId(doc.id);
    setDocsAlert(null);
    try {
      const res = await documentService.deleteDocument(doc.id);
      setConfirmDeleteDocId(null);
      setUserDocs((prev) => prev.filter((item) => item.id !== doc.id));
      setDocsAlert({
        type: res?.unpinned ? 'success' : 'warning',
        title: res?.unpinned ? 'Document Deleted' : 'Deletion Status Unconfirmed',
        message:
          res?.message ||
          (res?.unpinned
            ? `${doc.originalName} was unpinned from Pinata and removed.`
            : `${doc.originalName} was removed, but Pinata unpin confirmation was not received.`),
      });
    } catch (err) {
      setDocsAlert({
        type: 'error',
        title: 'Delete Failed',
        message: err.message || 'Could not delete document.',
      });
    } finally {
      setDocActionId(null);
    }
  }

  return (
    <section className="card card--lg rbac-card" aria-labelledby="identity-dir-heading">
      <div className="rbac-card__head">
        <div>
          <span className="badge">READ-ONLY VERIFICATION • IDENTITYREGISTRY V2</span>
          <h2 id="identity-dir-heading">IDENTITY DIRECTORY</h2>
          <p className="muted">
            Inspect registered AegisChain DIDs and run read-only on-chain verification against{' '}
            <code>{IDENTITY_REGISTRY_ADDRESS}</code> on Ethereum Sepolia (no gas required).
          </p>
        </div>
        <Button type="button" variant="white" size="sm" onClick={() => fetchIdentities(pagination.page)} disabled={loading}>
          {loading ? 'REFRESHING...' : 'REFRESH'}
        </Button>
      </div>

      <div className="rbac-toolbar">
        <div className="field rbac-search">
          <label htmlFor="identity-search">Search Directory</label>
          <input
            id="identity-search"
            type="search"
            placeholder="Filter by name, DID, or wallet address..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="rbac-meta">
          <span className="pill pill--white">IDENTITIES: {pagination.total}</span>
        </div>
      </div>

      {error && <Alert type="error" title="Directory Error">{error}</Alert>}
      {verifyError && <Alert type="error" title="Verification Error">{verifyError}</Alert>}

      {loading ? (
        <div className="rbac-empty" role="status">Loading identity directory...</div>
      ) : filteredIdentities.length === 0 ? (
        <div className="rbac-empty">
          {search.trim() ? 'No identities on this page match your search.' : 'No identities found.'}
        </div>
      ) : (
        <div className="rbac-table-wrap">
          <table className="rbac-table">
            <thead>
              <tr>
                <th>Identity Holder</th>
                <th>AegisChain DID</th>
                <th>Role</th>
                <th>Linked Wallet</th>
                <th>Verification Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredIdentities.map((item) => {
                const isVerifying = verifyingId === item.identityId;
                const result = verifyResults[item.identityId];
                const statusLabel = result ? (STATUS_LABELS[result.status] || result.status) : null;

                return (
                  <tr key={item.identityId}>
                    <td>
                      <strong>{item.name}</strong>
                    </td>
                    <td>
                      <code className="rbac-mono wrap">{item.identityId}</code>
                    </td>
                    <td>
                      <RoleBadge role={item.role} />
                    </td>
                    <td>
                      {item.walletAddress ? (
                        <code className="rbac-mono wrap">{item.walletAddress}</code>
                      ) : (
                        <span className="muted">Not Linked</span>
                      )}
                    </td>
                    <td>
                      {result ? (
                        <div className="rbac-verify-cell">
                          <span className={`pill ${result.verified ? '' : 'pill--white'}`}>
                            {statusLabel}
                          </span>
                          <span className="muted rbac-sub">{result.message}</span>
                        </div>
                      ) : (
                        <span className="muted">Not checked</span>
                      )}
                    </td>
                    <td>
                      <div className="rbac-role-actions">
                        <Button
                          type="button"
                          variant="yellow"
                          size="sm"
                          onClick={() => handleInspectIdentity(item)}
                          disabled={isVerifying}
                        >
                          {isVerifying ? 'VERIFYING...' : 'INSPECT / VERIFY'}
                        </Button>
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          onClick={() => handleLoadUserDocuments(item)}
                          disabled={docsLoading && inspectedUser?.identityId === item.identityId}
                        >
                          DOCUMENTS
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {inspectedUser && (
        <div className="vault-docs-panel" aria-live="polite">
          <div className="vault-docs-panel__head">
            <div>
              <h3>Encrypted Documents — {inspectedUser.name}</h3>
              <code className="rbac-mono wrap">{inspectedUser.identityId}</code>
            </div>
            <Button
              type="button"
              variant="white"
              size="sm"
              onClick={() => {
                setInspectedUser(null);
                setUserDocs([]);
                setDocsAlert(null);
              }}
            >
              CLOSE
            </Button>
          </div>

          {docsAlert && (
            <Alert type={docsAlert.type} title={docsAlert.title}>
              {docsAlert.message}
            </Alert>
          )}

          {docsLoading ? (
            <div className="rbac-empty" role="status">LOADING USER DOCUMENTS…</div>
          ) : userDocs.length === 0 ? (
            <div className="rbac-empty">No encrypted documents found for this identity.</div>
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
                    <th>Integrity</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {userDocs.map((doc) => {
                    const integrity = docVerifyResults[doc.id];
                    const busy = docActionId === doc.id;
                    const confirming = confirmDeleteDocId === doc.id;

                    return (
                      <tr key={doc.id}>
                        <td><strong>{doc.originalName}</strong></td>
                        <td>{doc.documentType}</td>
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
                            {integrity && (
                              <>
                                <span className={`pill ${integrity.intact ? '' : 'pill--white'}`}>
                                  {integrity.label}
                                </span>
                                <span className="muted rbac-sub">{integrity.message}</span>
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
                              onClick={() => handleVerifyUserDoc(doc)}
                              disabled={busy}
                            >
                              VERIFY
                            </Button>
                            <Button
                              type="button"
                              variant="yellow"
                              size="sm"
                              onClick={() => handleDownloadUserDoc(doc)}
                              disabled={busy}
                            >
                              DOWNLOAD
                            </Button>
                            {userRole === 'admin' && (
                              confirming ? (
                                <div className="rbac-confirm-bar">
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => handleDeleteUserDoc(doc)}
                                    disabled={busy}
                                  >
                                    CONFIRM
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="white"
                                    size="sm"
                                    onClick={() => setConfirmDeleteDocId(null)}
                                    disabled={busy}
                                  >
                                    CANCEL
                                  </Button>
                                </div>
                              ) : (
                                <Button
                                  type="button"
                                  variant="white"
                                  size="sm"
                                  onClick={() => setConfirmDeleteDocId(doc.id)}
                                  disabled={busy}
                                >
                                  DELETE
                                </Button>
                              )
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
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="rbac-pagination">
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => fetchIdentities(pagination.page - 1)}
            disabled={loading || pagination.page <= 1}
          >
            ← PREVIOUS
          </Button>
          <span className="rbac-page-info">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => fetchIdentities(pagination.page + 1)}
            disabled={loading || pagination.page >= pagination.totalPages}
          >
            NEXT →
          </Button>
        </div>
      )}
    </section>
  );
}
