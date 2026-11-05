import { CheckIcon } from '../Icons.jsx';

const MEASURES = [
  ['bcrypt password hashing', 'Passwords are salted and hashed; plaintext is never stored.'],
  ['JWT verification', 'Every protected request is checked for a valid signature and expiry.'],
  ['Protected API endpoints', 'Identity data is only returned to an authenticated caller.'],
  ['Environment-based secrets', 'The signing secret lives in server-side environment variables.'],
  ['Authentication rate limiting', 'Login and registration attempts are limited per IP address.'],
  ['HTTP security headers', 'Helmet sets hardened response headers on the API.'],
  ['MongoDB persistence', 'Identities are stored in a database, not in the browser.'],
];

function LockGraphic() {
  return (
    <svg className="lock-art" viewBox="0 0 240 280" role="img" aria-label="Illustration of a padlock inside a shield">
      <path d="M120 12l100 36v78c0 62-42 100-100 124C62 226 20 188 20 126V48z" fill="#ffe17c" stroke="#000" strokeWidth="6" />
      <path d="M86 126V98a34 34 0 0168 0v28" fill="none" stroke="#000" strokeWidth="12" strokeLinecap="square" />
      <rect x="64" y="124" width="112" height="86" fill="#171e19" stroke="#000" strokeWidth="6" />
      <circle cx="120" cy="164" r="12" fill="#b7c6c2" />
      <rect x="115" y="168" width="10" height="26" fill="#b7c6c2" />
    </svg>
  );
}

export default function SecuritySection() {
  return (
    <section className="section section--sage" id="security">
      <div className="container security">
        <div className="security__art"><LockGraphic /></div>
        <div>
          <h2 className="section__title section__title--left">Security you can inspect</h2>
          <ul className="security__list">
            {MEASURES.map(([title, text]) => (
              <li key={title}>
                <span className="icon-list__mark icon-list__mark--check"><CheckIcon size={16} /></span>
                <div><strong>{title}</strong><p>{text}</p></div>
              </li>
            ))}
          </ul>
          <p className="security__honest">
            Honest limits: JWTs are signed, not encrypted, so they carry only ids. Identities live in a central MongoDB database today. AegisChain is not decentralized yet, and nothing is anchored on a blockchain.
          </p>
        </div>
      </div>
    </section>
  );
}
