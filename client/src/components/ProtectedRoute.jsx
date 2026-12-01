import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Button from './Button.jsx';

// Client-side guard for UX only. Real protection is the backend requireAuth / requireRole middleware.
export default function ProtectedRoute({ children, allowedRoles }) {
  const { user, status, verifySession } = useAuth();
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

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    const hasRole = user?.role && allowedRoles.includes(user.role);
    if (!hasRole) {
      if (location.pathname !== '/dashboard') {
        return <Navigate to="/dashboard" replace state={{ accessDenied: true }} />;
      }
      return (
        <div className="fullpage-msg" role="alert">
          <h1>Access Denied</h1>
          <p>You do not have permission to view this page.</p>
        </div>
      );
    }
  }

  return children;
}
