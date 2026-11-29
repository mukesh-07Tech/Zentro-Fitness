import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { allowed } from '../lib/entitlements';

// Permission service for the website. Asks the SERVER what this gym may use (my_features) right after sign-in, keeps it in memory only
// (never in localStorage: a stale cached answer must not outlive a plan change), and refreshes on:
//   - a realtime change to this gym's entitlement version (plan change, override, add-on, gym status),
//   - the tab becoming visible again, and a 5-minute safety poll (covers time-based expiry such as trials and temporary overrides).
// Everything here only HIDES UI. The database (RLS) and the RPCs enforce the same rules independently.
const Ctx = createContext(null);
export const useTenant = () => useContext(Ctx);
const STALE_MS = 5 * 60 * 1000;

export function TenantProvider({ children }) {
  const { session, profile } = useAuth();
  const uid = session?.user?.id || null;
  const [st, setSt] = useState({ loading: true, error: null, data: null });
  const [perms, setPerms] = useState(null);
  const last = useRef(0);

  const load = useCallback(async (quiet) => {
    if (!uid) { setSt({ loading: false, error: null, data: null }); setPerms(null); return; }
    if (!quiet) setSt((s) => ({ ...s, loading: true }));
    const { data, error } = await supabase.rpc('my_features');
    last.current = Date.now();
    if (error) setSt((s) => ({ loading: false, error: error.message, data: quiet ? s.data : null }));
    else setSt({ loading: false, error: null, data });
  }, [uid]);

  useEffect(() => { load(false); }, [load, profile?.gym_id, profile?.approval_status]);

  // platform staff: what each role may do, so HQ can hide links the server would refuse anyway
  const isPlatform = st.data?.platform === true;
  const platformRole = isPlatform ? st.data.platform_role : null;
  useEffect(() => {
    if (!platformRole) { setPerms(null); return; }
    supabase.from('platform_role_permissions').select('area,can_write').eq('role', platformRole).then(({ data }) => setPerms(new Map((data || []).map((r) => [r.area, r.can_write]))));
  }, [platformRole]);

  const gymId = st.data?.gym?.id;
  useEffect(() => {
    if (!gymId) return undefined;
    const ch = supabase.channel('entitlements-' + gymId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gym_entitlement_version', filter: `gym_id=eq.${gymId}` }, () => load(true))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [gymId, load]);

  useEffect(() => {
    if (!uid) return undefined;
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 60000) load(true); };
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(() => { if (Date.now() - last.current > STALE_MS) load(true); }, 60000);
    return () => { document.removeEventListener('visibilitychange', onVis); clearInterval(t); };
  }, [uid, load]);

  // security monitoring: one login event per browser session (best effort, never blocks the UI)
  useEffect(() => {
    if (!uid || !st.data) return;
    try {
      const k = 'forge_login_logged_' + uid;
      if (sessionStorage.getItem(k)) return;
      sessionStorage.setItem(k, '1');
      supabase.rpc('record_login').then(() => {}, () => {});
    } catch { /* ignore */ }
  }, [uid, st.data]);

  const features = st.data?.features || {};
  const platformInfo = typeof st.data?.platform === 'object' ? st.data.platform : null;
  const value = useMemo(() => ({
    loading: st.loading, error: st.error, data: st.data, refresh: () => load(false),
    isPlatform, platformRole, platformInfo,
    gym: st.data?.gym || null, sub: st.data?.subscription || null, limits: st.data?.limits || {}, thresholds: st.data?.thresholds, features,
    has: (k) => allowed(features, k), hasAny: (ks) => allowed(features, ks),
    canPlatform: (area, write = false) => Boolean(perms && perms.has(area) && (!write || perms.get(area))),
  }), [st, isPlatform, platformRole, platformInfo, perms, load]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// Base path of the signed-in person's area: /hq for platform staff, /admin|/trainer|/client otherwise.
export function useBase() {
  const { role } = useAuth();
  const t = useTenant();
  return t?.isPlatform ? '/hq' : `/${role}`;
}
