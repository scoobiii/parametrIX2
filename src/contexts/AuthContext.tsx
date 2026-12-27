import React, { createContext, useContext, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import type { GoogleAuthDiagnostic } from '../kernel/googleAuthDiagnostics';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';

interface LocalOpenSourceAuthInput {
  email: string;
  displayName?: string;
  password?: string;
  role?: EcosystemRole;
}

interface AuthContextValue {
  user: User | null;
  backendProfile: AuthUserProfile | null;
  sessionToken: string | null;
  firebaseIdToken: string | null;
  googleAccessToken: string | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  authDiagnostic: GoogleAuthDiagnostic | null;
  signInWithGoogle: (role?: EcosystemRole) => Promise<User | null>;
  signInWithEmail: (email: string, password: string, role?: EcosystemRole) => Promise<User | null>;
  registerWithEmail: (email: string, password: string, displayName: string, role?: EcosystemRole) => Promise<User | null>;
  resetEmailPassword: (email: string) => Promise<void>;
  switchGoogleAccount: (role?: EcosystemRole) => Promise<User | null>;
  reuseOrSignInGoogle: (role?: EcosystemRole) => Promise<{
    user: User | null;
    profile: AuthUserProfile | null;
    reused: boolean;
  }>;
  signInLocalOpenSource: (input: LocalOpenSourceAuthInput) => Promise<AuthUserProfile>;
  connectGoogleDrive: () => Promise<string | null>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const FIREBASE_AUTH_RETIRED_MESSAGE =
  'Firebase Authentication foi aposentado neste projeto. Use autenticação 100% open-source (SQLite + scrypt + HMAC-SHA256) com @usuário ou e-mail e senha.';

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [backendProfile, setBackendProfile] = useState<AuthUserProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authDiagnostic, setAuthDiagnostic] = useState<GoogleAuthDiagnostic | null>(null);

  useEffect(() => {
    let active = true;

    const restoreOpenSourceSession = async () => {
      try {
        const resp = await fetch('/api/auth/session', {
          method: 'GET',
          credentials: 'include',
        });
        if (!active || !resp.ok) return;
        const data = (await resp.json()) as {
          authenticated?: boolean;
          profile?: AuthUserProfile | null;
        };
        if (data.authenticated && data.profile) {
          setBackendProfile({
            ...data.profile,
            offlineMode: false,
          });
          setSessionToken(data.profile.sessionToken ?? null);
        }
      } catch {
        // Local session probe unavailable; stay cleanly unauthenticated without external auth errors.
      } finally {
        if (active) setAuthReady(true);
      }
    };

    void restoreOpenSourceSession();

    return () => {
      active = false;
    };
  }, []);

  const signInLocalOpenSource = async (
    input: LocalOpenSourceAuthInput
  ): Promise<AuthUserProfile> => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthDiagnostic(null);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: input.email.trim(),
          displayName: input.displayName?.trim() || undefined,
          password: input.password || undefined,
          provider: 'proprietary',
          role: input.role ?? 'client',
          offlineMode: false,
        }),
      });
      const data = (await resp.json()) as {
        profile?: AuthUserProfile;
        sessionToken?: string;
        error?: string;
      };
      if (!resp.ok || !data.profile) {
        throw new Error(data.error || 'Falha na autenticação open-source SQLite.');
      }
      const resolved: AuthUserProfile = {
        ...data.profile,
        provider: 'proprietary',
        offlineMode: false,
      };
      setUser(null);
      setFirebaseIdToken(null);
      setBackendProfile(resolved);
      setSessionToken(data.sessionToken ?? resolved.sessionToken ?? null);
      setAuthReady(true);
      return resolved;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao autenticar na sessão open-source SQLite.';
      setAuthError(message);
      throw new Error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const refuseRetiredFirebaseAuth = (): never => {
    setAuthError(FIREBASE_AUTH_RETIRED_MESSAGE);
    throw new Error(FIREBASE_AUTH_RETIRED_MESSAGE);
  };

  const signInWithGoogle = async (_role: EcosystemRole = 'client'): Promise<User | null> => {
    return refuseRetiredFirebaseAuth();
  };

  const signInWithEmail = async (
    _email: string,
    _password: string,
    _role: EcosystemRole = 'client'
  ): Promise<User | null> => {
    return refuseRetiredFirebaseAuth();
  };

  const registerWithEmail = async (
    _email: string,
    _password: string,
    _displayName: string,
    _role: EcosystemRole = 'client'
  ): Promise<User | null> => {
    return refuseRetiredFirebaseAuth();
  };

  const resetEmailPassword = async (_email: string): Promise<void> => {
    return refuseRetiredFirebaseAuth();
  };

  const switchGoogleAccount = async (_role: EcosystemRole = 'client'): Promise<User | null> => {
    return refuseRetiredFirebaseAuth();
  };

  const reuseOrSignInGoogle = async (
    _role: EcosystemRole = 'client'
  ): Promise<{ user: User | null; profile: AuthUserProfile | null; reused: boolean }> => {
    if (backendProfile && !backendProfile.offlineMode) {
      return { user: null, profile: backendProfile, reused: true };
    }
    try {
      const sessResp = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'include',
      });
      if (sessResp.ok) {
        const sessData = (await sessResp.json()) as {
          authenticated?: boolean;
          profile?: AuthUserProfile | null;
        };
        if (sessData.authenticated && sessData.profile) {
          const resolved: AuthUserProfile = { ...sessData.profile, offlineMode: false };
          setBackendProfile(resolved);
          setSessionToken(resolved.sessionToken ?? null);
          return { user: null, profile: resolved, reused: true };
        }
      }
    } catch {
      // Fall through to honest unauthenticated response
    }
    setAuthError(FIREBASE_AUTH_RETIRED_MESSAGE);
    return { user: null, profile: null, reused: false };
  };

  const connectGoogleDrive = async (): Promise<string | null> => {
    return refuseRetiredFirebaseAuth();
  };

  const logout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthDiagnostic(null);
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
      setUser(null);
      setBackendProfile(null);
      setSessionToken(null);
      setFirebaseIdToken(null);
      setGoogleAccessToken(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha ao encerrar sessão.');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        backendProfile,
        sessionToken,
        firebaseIdToken,
        googleAccessToken,
        authReady,
        authBusy,
        authError,
        authDiagnostic,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetEmailPassword,
        switchGoogleAccount,
        reuseOrSignInGoogle,
        signInLocalOpenSource,
        connectGoogleDrive,
        logout,
        clearAuthError: () => {
          setAuthError(null);
          setAuthDiagnostic(null);
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
