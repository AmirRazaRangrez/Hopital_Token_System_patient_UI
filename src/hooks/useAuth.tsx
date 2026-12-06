import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Hospital, HospitalMember } from '../types/database';

interface AuthContextValue {
  loading: boolean;
  session: Session | null;
  user: User | null;
  hospital: Hospital | null;
  membership: HospitalMember | null;
  refreshHospitalContext: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [membership, setMembership] = useState<HospitalMember | null>(null);

  const loadHospitalContext = useCallback(async (userId: string | undefined) => {
    if (!userId) {
      setHospital(null);
      setMembership(null);
      return;
    }

    const { data: memberRow, error: memberErr } = await supabase
      .from('hospital_members')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (memberErr || !memberRow) {
      setMembership(null);
      setHospital(null);
      return;
    }

    setMembership(memberRow as HospitalMember);

    const { data: hospRow } = await supabase
      .from('hospitals')
      .select('*')
      .eq('id', memberRow.hospital_id)
      .maybeSingle();

    setHospital((hospRow as Hospital) || null);
  }, []);

  const refreshHospitalContext = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    await loadHospitalContext(data.session?.user?.id);
  }, [loadHospitalContext]);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      await loadHospitalContext(data.session?.user?.id);
      if (mounted) setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      loadHospitalContext(nextSession?.user?.id).finally(() => {
        if (mounted) setLoading(false);
      });
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadHospitalContext]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setHospital(null);
    setMembership(null);
    setSession(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        session,
        user: session?.user ?? null,
        hospital,
        membership,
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
