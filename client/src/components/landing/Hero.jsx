import Button from '../Button.jsx';
import { CheckIcon } from '../Icons.jsx';

function DashboardMockup() {
  return (
    <div className="mock" role="img" aria-label="Preview of the AegisChain dashboard showing a verified, active identity">
      <div className="mock__bar">
        <span style={{ background: '#ff5f57' }} />
        <span style={{ background: '#febc2e' }} />
        <span style={{ background: '#28c840' }} />
      </div>
      <div className="mock__body">
        <div className="mock__verified"><CheckIcon size={20} /> IDENTITY VERIFIED</div>
        <div className="mock__id">
          <small>AegisChain ID</small>
          <code>did:aegischain:7f31...91bc</code>
        </div>
        <div className="mock__row">
          <div className="mock__card mock__card--sage"><small>Status</small><strong>ACTIVE</strong></div>
          <div className="mock__card mock__card--yellow"><small>Authentication</small><strong>SECURED</strong></div>
        </div>
        <div className="mock__card mock__card--charcoal">
          <small>Security checks</small>
          <strong>4 / 4 passed</strong>
          <div className="mock__meter"><i /><i /><i /><i /></div>
        </div>
      </div>
    </div>
  );
}

export default function Hero() {
  return (
    <section className="hero dots" id="home">
      <div className="container hero__grid">
        <div>
          <span className="badge">SECURE DIGITAL IDENTITY</span>
          <h1 className="hero__title">
            Your <span className="outline">Identity.</span><br />
            Your Access.<br />
            Your Control.
          </h1>
          <p className="hero__lead">
            AegisChain provides a secure foundation for creating, authenticating, and verifying digital identities while preparing access management for decentralized infrastructure.
          </p>
          <div className="hero__cta">
            <Button to="/register">Create Your Identity</Button>
            <Button to="/login" variant="white">Login</Button>
          </div>
        </div>
        <DashboardMockup />
      </div>
    </section>
  );
}
