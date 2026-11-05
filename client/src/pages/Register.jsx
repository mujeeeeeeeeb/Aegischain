import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import { ShieldIcon } from '../components/Icons.jsx';
import Navbar from '../components/Navbar.jsx';
import PasswordField from '../components/PasswordField.jsx';
import TextField from '../components/TextField.jsx';
import CopyButton from '../components/CopyButton.jsx';
import { authService } from '../services/authService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Mirrors the server rules. The server re-validates everything; this is only for fast feedback.
function validate({ name, email, password, confirm }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Full name is required.';
  if (!email.trim()) errors.email = 'Email address is required.';
  else if (!EMAIL_RE.test(email.trim())) errors.email = 'Enter a valid email address.';
  if (!password) errors.password = 'Password is required.';
  else if (password.length < 12 || password.length > 128) errors.password = 'Password must be 12–128 characters.';
  if (!confirm) errors.confirm = 'Confirm your password.';
  else if (confirm !== password) errors.confirm = 'Passwords do not match.';
  return errors;
}

export default function Register() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState(null);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setLoading(true);
    try {
      const data = await authService.register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
      setCreated(data.user);
      setForm({ name: '', email: '', password: '', confirm: '' });
    } catch (err) {
      if (err.fields) setErrors({ name: err.fields.name, email: err.fields.email, password: err.fields.password });
      setFormError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="auth-page">
        <section className="auth-page__brand dots" aria-labelledby="reg-brand-title">
          <div className="auth-page__brand-inner">
            <span className="badge">SECURE DIGITAL IDENTITY</span>
            <h1 id="reg-brand-title">Create Your Digital Identity</h1>
            <p>Register securely and receive your unique AegisChain identity.</p>
            <div className="id-card-art" aria-hidden="true">
              <div className="id-card-art__top"><ShieldIcon size={28} /><span>AEGISCHAIN ID</span></div>
              <code>did:aegischain:7f31…91bc</code>
              <div className="id-card-art__bar" />
              <div className="id-card-art__bar id-card-art__bar--short" />
            </div>
          </div>
        </section>

        <section className="auth-page__form" aria-label="Registration">
          {created ? (
            <div className="card card--lg success-panel" role="status">
              <span className="badge badge--charcoal">REGISTRATION COMPLETE</span>
              <h2>IDENTITY CREATED</h2>
              <p>Welcome, {created.name}. Your AegisChain identity ID:</p>
              <code className="did-value">{created.identityId}</code>
              <CopyButton value={created.identityId} />
              <p className="muted">This is an AegisChain project-specific identifier. It is not yet a standards-based DID or anchored on a blockchain.</p>
              <Button onClick={() => navigate('/login', { state: { email: created.email } })}>Continue to Login</Button>
            </div>
          ) : (
            <form className="card card--lg form" onSubmit={handleSubmit} noValidate>
              <h2>Register</h2>
              {formError && <Alert title="Could not create identity">{formError}</Alert>}
              <TextField id="name" label="Full Name" autoComplete="name" value={form.name} onChange={update('name')} error={errors.name} />
              <TextField id="email" label="Email Address" type="email" autoComplete="email" value={form.email} onChange={update('email')} error={errors.email} />
              <PasswordField id="password" label="Password" autoComplete="new-password" value={form.password} onChange={update('password')} error={errors.password} hint="12–128 characters." />
              <PasswordField id="confirm" label="Confirm Password" autoComplete="new-password" value={form.confirm} onChange={update('confirm')} error={errors.confirm} />
              <Button type="submit" disabled={loading} className="btn--block">{loading ? 'CREATING…' : 'CREATE IDENTITY →'}</Button>
              <p className="form__alt">Already registered? <Link to="/login">Log in</Link></p>
            </form>
          )}
        </section>
      </main>
    </>
  );
}
