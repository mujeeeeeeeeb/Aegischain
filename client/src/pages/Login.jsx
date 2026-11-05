import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import Navbar from '../components/Navbar.jsx';
import PasswordField from '../components/PasswordField.jsx';
import TextField from '../components/TextField.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await login(email.trim(), password);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="login-page">
        <form className="card card--lg form login-card" onSubmit={handleSubmit} noValidate>
          <h1>Welcome Back</h1>
          <p className="muted">Verify your identity to continue.</p>
          {location.state?.email && !error && <Alert type="success" title="Identity created">Log in with the email and password you just registered.</Alert>}
          {error && <Alert title="Login failed">{error}</Alert>}
          <TextField id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <PasswordField id="password" label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button type="submit" disabled={loading} className="btn--block">{loading ? 'VERIFYING…' : 'VERIFY & LOGIN →'}</Button>
          <p className="form__alt">No identity yet? <Link to="/register">Create one</Link></p>
        </form>
      </main>
    </>
  );
}
