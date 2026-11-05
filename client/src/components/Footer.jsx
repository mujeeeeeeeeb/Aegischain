import { Link } from 'react-router-dom';
import { DOCS_URL } from '../config.js';
import Logo from './Logo.jsx';

export default function Footer() {
  return (
    <footer className="footer on-dark">
      <div className="container footer__grid">
        <div>
          <Logo light />
          <p className="footer__blurb">Secure identity creation, authentication and verification, built to grow into decentralized access control.</p>
        </div>
        <nav aria-label="Product">
          <h3>Product</h3>
          <ul>
            <li><Link to="/#features">Features</Link></li>
            <li><Link to="/#how-it-works">How It Works</Link></li>
            <li><Link to="/register">Register</Link></li>
          </ul>
        </nav>
        <nav aria-label="Security">
          <h3>Security</h3>
          <ul>
            <li><Link to="/#security">Security</Link></li>
            <li><Link to="/login">Login</Link></li>
          </ul>
        </nav>
        <nav aria-label="Resources">
          <h3>Resources</h3>
          <ul>
            <li><a href={DOCS_URL} target="_blank" rel="noopener noreferrer">Documentation</a></li>
            <li><Link to="/#about">About</Link></li>
          </ul>
        </nav>
      </div>
      <div className="container footer__legal">© 2026 AegisChain. Secure Identity Infrastructure.</div>
    </footer>
  );
}
