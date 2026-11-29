// Receives payment-gateway webhooks (Razorpay-compatible format) and records them through the service-role-only DB function.
// SECURITY: the signature is verified FIRST over the raw body; nothing is trusted from the payload until it matches.
// A payment only counts as revenue when this function (or an authorised HQ user) marks it verified. Idempotent per event id.
// Required secrets: BILLING_WEBHOOK_SECRET (the webhook secret configured in the gateway dashboard).
// STATUS: written but not exercised against a live gateway.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const enc = new TextEncoder();
async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const secret = Deno.env.get('BILLING_WEBHOOK_SECRET');
  if (!secret) return new Response('not configured', { status: 503 });
  const raw = await req.text();
  const given = req.headers.get('x-razorpay-signature') ?? '';
  if (!safeEqual(await hmacHex(secret, raw), given)) return new Response('invalid signature', { status: 401 });

  let evt: any;
  try { evt = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  const type: string = evt.event ?? '';
  const pay = evt.payload?.payment?.entity;
  if (!pay || !['payment.captured', 'payment.failed'].includes(type)) return new Response('ignored', { status: 200 });
  const eventId = req.headers.get('x-razorpay-event-id') ?? `${type}:${pay.id}`;
  const invoiceId = pay.notes?.invoice_id;
  if (!invoiceId) return new Response('ignored: no invoice reference', { status: 200 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await admin.rpc('record_gateway_payment', {
    p_provider: 'razorpay', p_event_id: eventId, p_event_type: type, p_invoice: invoiceId,
    p_amount: Number(pay.amount) / 100,                      // gateway amounts are in the minor unit (paise)
    p_gateway_payment_id: pay.id, p_gateway_order_id: pay.order_id ?? null,
    p_success: type === 'payment.captured', p_failure_reason: pay.error_description ?? null, p_payload: evt,
  });
  if (error) return new Response('error', { status: 500 });   // gateway will retry; the DB function is idempotent
  return new Response(JSON.stringify({ result: data }), { status: 200, headers: { 'content-type': 'application/json' } });
});
