import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Alert from '../components/Alert.jsx';
import BlockchainRegistry from '../components/BlockchainRegistry.jsx';
import Button from '../components/Button.jsx';
import CopyButton from '../components/CopyButton.jsx';
import DocumentVault from '../components/DocumentVault.jsx';
import { CheckIcon } from '../components/Icons.jsx';
import IdentityDirectory from '../components/IdentityDirectory.jsx';
import Logo from '../components/Logo.jsx';
import RoleBadge from '../components/RoleBadge.jsx';
import UserManagementTable from '../components/UserManagementTable.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const SECURITY_ITEMS = ['Password Protected', 'Identity Created', 'Authentication Verified', 'Protected Session'];

export function getTabsForRole(role) {
  if (role === 'admin') {
    return [
      { id: 'identity', label: 'MY IDENTITY' },
      { id: 'users', label: 'USER MANAGEMENT' },
      { id: 'directory', label: 'IDENTITY DIRECTORY' },
    ];
  }
  if (role === 'verifier') {
    return [
      { id: 'identity', label: 'MY IDENTITY' },
      { id: 'directory', label: 'IDENTITY DIRECTORY' },
    ];
  }
  return [
    { id: 'identity', label: 'MY IDENTITY' },
    { id: 'documents', label: 'MY DOCUMENTS' },
  ];
}

export default function Dashboard() {
  const { user, session, logout, verifySession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const role = user?.role || 'user';
  const tabs = getTabsForRole(role);
  const [activeTab, setActiveTab] = useState('identity');

  useEffect(() => {
    if (!tabs.some((t) => t.id === activeTab)) {
      setActiveTab('identity');
    }
  }, [tabs, activeTab]);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  const expires = session?.expiresAt ? new Date(session.expiresAt).toLocaleString() : '—';

  return (
    <div className="dash">
      <header className="dash__bar">
        <div className="container dash__bar-inner">
          <Logo />
          <div className="dash__bar-actions">
            <RoleBadge role={role} />
            <Button variant="white" size="sm" onClick={handleLogout}>LOG OUT</Button>
          </div>
        </div>
      </header>

      <main className="container dash__main">
        <div className="dash__header-row">
          <h1 className="dash__title">IDENTITY CONTROL CENTER</h1>
        </div>

        {location.state?.accessDenied && (
          <div className="dash__alert">
            <Alert type="error" title="Access Denied">
              You do not have permission to access that restricted page.
            </Alert>
          </div>
        )}

        {tabs.length > 1 && (
          <nav className="dash-tabs" aria-label="Dashboard sections">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`btn btn--sm dash-tab ${activeTab === tab.id ? 'btn--yellow is-active' : 'btn--white'}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}

        {activeTab === 'identity' && (
          <>
            <section className="card card--lg status-card" aria-labelledby="status-heading">
              <div className="status-card__head">
                <span className="status-card__check"><CheckIcon size={26} /></span>
                <h2 id="status-heading">IDENTITY VERIFIED</h2>
              </div>
              <div className="status-card__id">
                <span className="label">AegisChain ID</span>
                <div className="status-card__id-row">
                  <code className="did-value">{user.identityId}</code>
                  <CopyButton value={user.identityId} />
                </div>
              </div>
            </section>

            <div className="dash__grid">
              <section className="card card--sage" aria-labelledby="acct-heading">
                <h2 id="acct-heading">Account</h2>
                <dl className="details">
                  <div><dt>Account</dt><dd>{user.name}</dd></div>
                  <div><dt>Email</dt><dd className="wrap">{user.email}</dd></div>
                  <div><dt>Role</dt><dd><RoleBadge role={role} /></dd></div>
                  <div><dt>Status</dt><dd><span className="pill">ACTIVE</span></dd></div>
                  <div><dt>Authentication</dt><dd><span className="pill">VERIFIED</span></dd></div>
                  <div><dt>Linked Wallet</dt><dd className="wrap">{user.walletAddress ? <code>{user.walletAddress}</code> : 'Not Linked'}</dd></div>
                  <div><dt>Session expires</dt><dd>{expires}</dd></div>
                </dl>
              </section>

              <section className="card card--charcoal on-dark" aria-labelledby="sec-heading">
                <h2 id="sec-heading">SECURITY STATUS</h2>
                <ul className="checklist">
                  {SECURITY_ITEMS.map((item) => (
                    <li key={item}>
                      <span className="checklist__mark"><CheckIcon size={16} /></span>
                      <span>{item}</span>
                      <span className="checklist__state">✓ OK</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            <p className="muted dash__note">
              Logging out clears the token on this device. The server does not revoke already-issued tokens yet, so a copied token stays valid until it expires.
            </p>

            <BlockchainRegistry
              userIdentityId={user.identityId}
              linkedWalletAddress={user.walletAddress}
              onWalletLinked={verifySession}
            />
          </>
        )}

        {activeTab === 'documents' && role === 'user' && (
          <DocumentVault />
        )}

        {activeTab === 'users' && role === 'admin' && (
          <UserManagementTable currentUserEmail={user.email} />
        )}

        {activeTab === 'directory' && (role === 'admin' || role === 'verifier') && (
          <IdentityDirectory userRole={role} />
        )}
      </main>
    </div>
  );
}
