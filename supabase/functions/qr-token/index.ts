// Issues today's signed QR for the calling trainer. The secret never leaves the server.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { signQr } from '../_shared/qrToken.js';
import { cors, json } from '../_shared/http.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: allowed } = await admin.rpc('hit_rate_limit', { p_key: 'qr:' + user.id, p_max: 30, p_window_seconds: 60 });
    if (!allowed) return json({ error: 'rate_limited' }, 429);
    const body = await req.json().catch(() => ({}));
    const kind = body?.kind === 'out' ? 'out' : 'in';
    // the DB checks the caller is an approved trainer; rotate invalidates the old code of this type
    const { data, error } = await asUser.rpc(body?.rotate ? 'rotate_qr_token' : 'issue_qr_token', { p_kind: kind });
    if (error || !data?.length) return json({ error: error?.message ?? 'not_allowed' }, 403);
    const t = data[0];
    const token = await signQr({ t: t.trainer_id, j: t.jti, d: t.gym_date, k: t.kind, exp: Math.floor(new Date(t.expires_at).getTime() / 1000) }, Deno.env.get('QR_SIGNING_SECRET')!);
    return json({ token, kind: t.kind, gym_date: t.gym_date, expires_at: t.expires_at });
  } catch (_e) {
    return json({ error: 'server_error' }, 500);
  }
});
