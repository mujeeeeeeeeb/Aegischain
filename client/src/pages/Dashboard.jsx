import { useNavigate } from 'react-router-dom';
import BlockchainRegistry from '../components/BlockchainRegistry.jsx';
import Button from '../components/Button.jsx';
import CopyButton from '../components/CopyButton.jsx';
import { CheckIcon } from '../components/Icons.jsx';
import Logo from '../components/Logo.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const SECURITY_ITEMS = ['Password Protected', 'Identity Created', 'Authentication Verified', 'Protected Session'];

export default function Dashboard() {
  const { user, session, logout, verifySession } = useAuth();
  const navigate = useNavigate();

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
          <Button variant="white" size="sm" onClick={handleLogout}>LOG OUT</Button>
        </div>
      </header>

      <main className="container dash__main">
        <h1 className="dash__title">IDENTITY CONTROL CENTER</h1>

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
      </main>
    </div>
  );
}
