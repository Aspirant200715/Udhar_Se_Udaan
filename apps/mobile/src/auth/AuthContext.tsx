import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onUnauthenticated, setToken } from '../api/client';
import { clearSession, loadSession, saveSession, type Session } from './session';

type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; session: Session };

type AuthValue = AuthState & {
  signIn: (s: Session) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const signOut = useCallback(async () => {
    setToken(null);
    await clearSession();
    setState({ status: 'signedOut' });
  }, []);

  const signIn = useCallback(async (session: Session) => {
    await saveSession(session);
    setToken(session.token);
    setState({ status: 'signedIn', session });
  }, []);

  useEffect(() => {
    loadSession().then((session) => {
      setToken(session?.token ?? null);
      setState(session ? { status: 'signedIn', session } : { status: 'signedOut' });
    });
  }, []);

  // The server is the authority on sessions: if it says the token is no good, log out.
  useEffect(() => {
    onUnauthenticated(() => void signOut());
    return () => onUnauthenticated(null);
  }, [signOut]);

  const value = useMemo(() => ({ ...state, signIn, signOut }), [state, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
