// Verifies the QR signature and the caller, then records check-in/out through the service-role-only DB function.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { verifyQr } from '../_shared/qrToken.js';
import { cors, json } from '../_shared/http.ts';

const KNOWN = ['invalid_or_expired_qr', 'wrong_trainer', 'already_checked_in', 'not_checked_in', 'too_soon', 'client_not_approved', 'gym_inactive', 'feature_unavailable'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: allowed } = await admin.rpc('hit_rate_limit', { p_key: 'scan:' + user.id, p_max: 10, p_window_seconds: 60 });
    if (!allowed) return json({ error: 'rate_limited' }, 429);

    const { token } = await req.json();
    let p;
    try { p = await verifyQr(token, Deno.env.get('QR_SIGNING_SECRET')!); }
    catch (e) { return json({ error: (e as Error).message }, 400); }

    // client id comes from the verified JWT, never from the request body; server time is used by the DB
    const { data, error } = await admin.rpc('scan_attendance', { p_client: user.id, p_trainer: p.t, p_jti: p.j });
    if (error) {
      const code = KNOWN.find((k) => error.message.includes(k)) ?? 'error';
      return json({ error: code }, code === 'error' ? 500 : 400);
    }
    return json(data);
  } catch (_e) {
    return json({ error: 'server_error' }, 500);
  }
});
