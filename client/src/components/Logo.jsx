import { Link } from 'react-router-dom';

// Black square containing a yellow shield with a lightning bolt.
export function LogoMark({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" fill="#000" />
      <path d="M16 5l9 3v7c0 5.500-3.800 9.400-9 11-5.200-1.600-9-5.500-9-11V8z" fill="#ffe17c" />
      <path d="M17.500 9l-5 8H16l-1.500 6 5-8H16z" fill="#000" />
    </svg>
  );
}

export default function Logo({ light = false }) {
  return (
    <Link to="/" className={`logo ${light ? 'logo--light' : ''}`} aria-label="AegisChain home">
      <LogoMark />
      <span className="logo__text">AEGISCHAIN</span>
    </Link>
  );
}
