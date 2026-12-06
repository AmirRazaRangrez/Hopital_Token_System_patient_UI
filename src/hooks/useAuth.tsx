import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Hospital, HospitalAccount } from '../types/database';

const SESSION_STORAGE_KEY = 'medqueue_session_token';

interface AuthContextValue {
  loading: boolean;
  sessionToken: string | null;
  hospital: Hospital | null;
  account: HospitalAccount | null;
  setAuthSession: (token: string, hospital: Hospital, account: HospitalAccount) => void;
  refreshHospitalContext: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [sessionToken, setSessionToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [account, setAccount] = useState<HospitalAccount | null>(null);

  const loadFromToken = useCallback(async (token: string | null) => {
    if (!token) {
      setHospital(null);
      setAccount(null);
      return;
    }

    const { data, error } = await supabase.rpc('get_session_context', {
      p_session_token: token,
    });

    if (error || !data) {
      try {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      setSessionToken(null);
      setHospital(null);
      setAccount(null);
      return;
    }

    const payload = data as { hospital: Hospital; account: HospitalAccount };
    setHospital(payload.hospital);
    setAccount(payload.account);
  }, []);

  useEffect(() => {
    let mounted = true;
    loadFromToken(sessionToken).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [loadFromToken, sessionToken]);

  const setAuthSession = useCallback(
    (token: string, nextHospital: Hospital, nextAccount: HospitalAccount) => {
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, token);
      } catch {
        // ignore
      }
      setSessionToken(token);
      setHospital(nextHospital);
      setAccount(nextAccount);
    },
    []
  );

  const refreshHospitalContext = useCallback(async () => {
    await loadFromToken(sessionToken);
  }, [loadFromToken, sessionToken]);

  const signOut = useCallback(async () => {
    const tok = sessionToken;
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    setSessionToken(null);
    setHospital(null);
    setAccount(null);
    if (tok) {
      await supabase.rpc('logout_hospital_session', { p_session_token: tok });
    }
  }, [sessionToken]);

  return (
    <AuthContext.Provider
      value={{
        loading,
        sessionToken,
        hospital,
        account,
        setAuthSession,
        refreshHospitalContext,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
