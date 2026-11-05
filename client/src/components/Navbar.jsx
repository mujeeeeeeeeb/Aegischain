import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Button from './Button.jsx';
import { CloseIcon, MenuIcon } from './Icons.jsx';
import Logo from './Logo.jsx';

const LINKS = [
  { to: '/', label: 'Home' },
  { to: '/#features', label: 'Features' },
  { to: '/#how-it-works', label: 'How It Works' },
  { to: '/#security', label: 'Security' },
  { to: '/#about', label: 'About' },
];

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location]);

  return (
    <header className="navbar">
      <div className="navbar__inner">
        <Logo />
        <nav className={`navbar__links ${open ? 'is-open' : ''}`} id="primary-nav" aria-label="Primary">
          {LINKS.map((l) => (<Link key={l.label} to={l.to}>{l.label}</Link>))}
          <div className="navbar__mobile-actions">
            <Button to="/login" variant="white" size="sm">Log In</Button>
            <Button to="/register" size="sm">Create Identity</Button>
          </div>
        </nav>
        <div className="navbar__actions">
          <Link to="/login" className="navbar__login">Log In</Link>
          <Button to="/register" size="sm">Create Identity</Button>
        </div>
        <button
          type="button"
          className="navbar__toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="primary-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
        >
          {open ? <CloseIcon /> : <MenuIcon />}
        </button>
      </div>
    </header>
  );
}
