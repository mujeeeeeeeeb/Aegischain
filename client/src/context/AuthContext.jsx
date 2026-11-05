import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { setUnauthorizedHandler, tokenStore } from '../services/api.js';
import { authService } from '../services/authService.js';

const AuthContext = createContext(null);

// status: 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable' (server unreachable)
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState(tokenStore.get() ? 'loading' : 'unauthenticated');

  const clearAuth = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    setSession(null);
    setStatus('unauthenticated');
  }, []);

  // Ask the backend (GET /api/auth/me) to verify the token. The server is the source of truth.
  const verifySession = useCallback(async () => {
    try {
      const data = await authService.me();
      setUser(data.user);
      setSession(data.session);
      setStatus('authenticated');
      return true;
    } catch (err) {
      if (err.status === 401) clearAuth();
      else setStatus('unavailable');
      return false;
    }
  }, [clearAuth]);

  useEffect(() => {
    setUnauthorizedHandler(clearAuth);
    if (tokenStore.get()) verifySession();
  }, [clearAuth, verifySession]);

  const login = useCallback(
    async (email, password) => {
      const data = await authService.login({ email, password });
      tokenStore.set(data.token);
      // Every authenticated entry passes through /me so the UI shows server-verified identity.
      const verified = await verifySession();
      if (!verified) throw new Error('Login succeeded but the session could not be verified. Try again.');
    },
    [verifySession]
  );

  // Clears the token on this device only. Stateless JWTs are not revoked server-side (no revocation list yet).
  const logout = useCallback(() => clearAuth(), [clearAuth]);

  const value = useMemo(
    () => ({ user, session, status, isAuthenticated: status === 'authenticated', login, logout, verifySession }),
    [user, session, status, login, logout, verifySession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
