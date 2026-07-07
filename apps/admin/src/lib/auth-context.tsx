'use client';

import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { components } from '@fluentbd/shared/client';
import { clearAccessToken, setAccessToken } from './access-token';
import { apiClient, refreshAccessToken, registerOnSessionExpired } from './api';
import { isStaff } from './rbac';

type AuthUser = components['schemas']['AuthUserDto'];
type AuthSession = components['schemas']['AuthSessionDto'];

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  /** Persist a freshly-verified staff session (the caller must have checked `isStaff` first). */
  login: (session: AuthSession) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): ReactNode {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const bootstrapped = useRef(false);

  const reset = useCallback(() => {
    clearAccessToken();
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  // Route a mid-session token failure (any 401 that can't be refreshed) back to a clean unauth state.
  useEffect(() => {
    registerOnSessionExpired(reset);
    return () => registerOnSessionExpired(null);
  }, [reset]);

  // Refresh-before-render: obtain an access token from the httpOnly refresh cookie, then confirm the
  // session is a valid STAFF session via GET /me. Until this resolves, status stays 'loading' and the
  // gate shows a neutral loader — admin content is never rendered for a non-staff/expired token.
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void (async () => {
      const token = await refreshAccessToken();
      if (!token) return reset();
      const { data, error } = await apiClient().GET('/me');
      if (error || !data || !isStaff(data.data.roles)) return reset();
      setUser(data.data);
      setStatus('authenticated');
    })();
  }, [reset]);

  const login = useCallback(async (session: AuthSession) => {
    setAccessToken(session.access);
    // Stash the refresh token in the httpOnly cookie (server route handler).
    await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh: session.refresh }),
    });
    setUser(session.user);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/session/logout', { method: 'POST' });
    } catch {
      // best-effort
    }
    reset();
  }, [reset]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, logout }),
    [status, user, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within <AuthProvider>.');
  }
  return ctx;
}
