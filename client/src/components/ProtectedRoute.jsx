import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Button from './Button.jsx';

// Client-side guard for UX only. Real protection is the backend requireAuth middleware on /api/auth/me.
export default function ProtectedRoute({ children }) {
  const { status, verifySession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <div className="fullpage-msg" role="status"><p>VERIFYING SESSION…</p></div>;
  }
  if (status === 'unavailable') {
    return (
      <div className="fullpage-msg">
        <h1>Server unreachable</h1>
        <p>We could not verify your session. Check that the backend is running.</p>
        <Button onClick={verifySession}>Try again</Button>
      </div>
    );
  }
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return children;
}
