import { ChainIcon, FingerprintIcon, KeyIcon, LockIcon, ShieldIcon, UserCheckIcon } from '../Icons.jsx';

const FEATURES = [
  { icon: <FingerprintIcon />, title: 'Unique Digital Identity', text: 'Generate a unique did:aegischain:<UUID> for each account.' },
  { icon: <LockIcon />, title: 'Secure Authentication', text: 'Passwords protected with bcrypt hashing.' },
  { icon: <UserCheckIcon />, title: 'Identity Verification', text: 'Verify authenticated users through protected backend routes.' },
  { icon: <KeyIcon />, title: 'JWT Sessions', text: 'Secure short-lived authentication tokens.' },
  { icon: <ShieldIcon />, title: 'Protected Resources', text: 'Unauthenticated users cannot access protected dashboard information.' },
  { icon: <ChainIcon />, title: 'Blockchain Ready', text: 'Architecture prepared for later smart-contract and Verifiable Credential integration.' },
];

export default function Features() {
  return (
    <section className="section section--yellow dots bordered" id="features">
      <div className="container">
        <h2 className="section__title">What AegisChain does today</h2>
        <div className="grid-3">
          {FEATURES.map((f) => (
            <article className="card card--hover feature" key={f.title}>
              <div className="feature__icon">{f.icon}</div>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
