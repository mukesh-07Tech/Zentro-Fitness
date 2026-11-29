// Sends queued notification deliveries by email (Resend) and WhatsApp (Cloud API or Twilio). Run every minute from cron.
// Auth: header x-cron-secret must equal CRON_SECRET. Provider keys stay in function secrets.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { cors, json } from '../_shared/http.ts';

const MAX_ATTEMPTS = 5;
const phoneE164 = (p?: string | null) => { if (!p) return null; const d = p.replace(/[^\d+]/g, ''); if (d.startsWith('+')) return d; return d.length === 10 ? '+91' + d : '+' + d; };

async function sendEmail(to: string, subject: string, text: string) {
  const key = Deno.env.get('RESEND_API_KEY'); const from = Deno.env.get('RESEND_FROM_EMAIL');
  if (!key || !from) return { skip: 'email_not_configured' };
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, text }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`resend ${r.status}: ${b.message ?? ''}`);
  return { id: b.id };
}

async function sendWhatsApp(to: string, text: string) {
  const provider = Deno.env.get('WHATSAPP_PROVIDER') ?? 'cloud_api';
  if (provider === 'twilio') {
    const sid = Deno.env.get('TWILIO_ACCOUNT_SID'); const tok = Deno.env.get('TWILIO_AUTH_TOKEN'); const from = Deno.env.get('TWILIO_WHATSAPP_FROM');
    if (!sid || !tok || !from) return { skip: 'whatsapp_not_configured' };
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${sid}:${tok}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ From: from, To: 'whatsapp:' + to, Body: text }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`twilio ${r.status}: ${b.message ?? ''}`);
    return { id: b.sid };
  }
  const token = Deno.env.get('WHATSAPP_TOKEN'); const pid = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !pid) return { skip: 'whatsapp_not_configured' };
  // Note: outside the 24h customer-service window WhatsApp only delivers pre-approved templates. See README.
  const r = await fetch(`https://graph.facebook.com/v20.0/${pid}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'text', text: { body: text } }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`whatsapp ${r.status}: ${b.error?.message ?? ''}`);
  return { id: b.messages?.[0]?.id };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: jobs, error } = await admin.from('notification_delivery_logs').select('*, n:notifications(user_id,title,body)').in('status', ['queued']).lt('attempts', MAX_ATTEMPTS).order('created_at').limit(50);
  if (error) return json({ error: error.message }, 500);
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const j of jobs ?? []) {
    try {
      const uid = j.n.user_id; const text = [j.n.title, j.n.body].filter(Boolean).join('\n');
      let res;
      if (j.channel === 'email') {
        const { data: u } = await admin.auth.admin.getUserById(uid);
        if (!u?.user?.email) throw new Error('no email address');
        res = await sendEmail(u.user.email, j.n.title, text + '\n\n— FORGE FITNESS');
      } else {
        const { data: p } = await admin.from('profiles').select('phone').eq('id', uid).maybeSingle();
        const to = phoneE164(p?.phone); if (!to) throw new Error('no phone number');
        res = await sendWhatsApp(to, text);
      }
      if ('skip' in res) { out.skipped++; continue; } // provider not configured: leave queued
      await admin.from('notification_delivery_logs').update({ status: 'sent', attempts: j.attempts + 1, provider_message_id: res.id ?? null, sent_at: new Date().toISOString(), last_error: null }).eq('id', j.id);
      out.sent++;
    } catch (e) {
      const attempts = j.attempts + 1;
      await admin.from('notification_delivery_logs').update({ status: attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', attempts, last_error: String((e as Error).message).slice(0, 300) }).eq('id', j.id);
      out.failed++;
    }
  }
  return json(out);
});
