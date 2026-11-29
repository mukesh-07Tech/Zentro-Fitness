// Creates a gateway order for one of the CALLER'S OWN open invoices. The amount comes from the database, never from the browser.
// If no gateway keys are configured it answers online_payment_not_configured and the UI shows the manual payment instructions instead.
// Required secrets for online payment: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET. STATUS: written but not exercised against a live gateway.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { cors, json } from '../_shared/http.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);
    const { invoice_id } = await req.json();
    // RLS decides whether this user may see the invoice (gym admins see their own gym's invoices only)
    const { data: inv } = await asUser.from('saas_invoices').select('id, number, total, currency, status').eq('id', invoice_id).maybeSingle();
    if (!inv || inv.status !== 'open') return json({ error: 'invoice_not_payable' }, 400);
    const keyId = Deno.env.get('RAZORPAY_KEY_ID'), keySecret = Deno.env.get('RAZORPAY_KEY_SECRET');
    if (!keyId || !keySecret) return json({ error: 'online_payment_not_configured' }, 200);
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
      body: JSON.stringify({ amount: Math.round(Number(inv.total) * 100), currency: inv.currency, receipt: inv.number, notes: { invoice_id: inv.id } }),
    });
    if (!res.ok) return json({ error: 'gateway_error' }, 502);
    const order = await res.json();
    return json({ order_id: order.id, key_id: keyId, amount: order.amount, currency: order.currency, invoice: inv.number });
  } catch (_e) { return json({ error: 'server_error' }, 500); }
});
