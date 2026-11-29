import { useMemo, useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Progress, Table, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import PlanComparison from '../../components/PlanComparison.jsx';
import { StatusBadge } from '../../components/Gate.jsx';
import { useTenant } from '../../contexts/TenantContext.jsx';
import { fmtD, fmtDT } from '../../lib/util';
import { fmtStorage, fmtNum, limitPct, money, subscriptionNotice } from '../../lib/entitlements';

const LEVEL = { ok: ['ok', 'OK'], warning: ['warn', 'Warning'], high: ['warn', 'High usage'], limit: ['bad', 'Limit reached'] };

// The gym admin's view of their OWN subscription. Read-only apart from asking FORGE HQ for a change: a gym can never change its own plan or features.
export default function Subscription() {
  const t = useTenant(); const toast = useToast();
  const [tab, setTab] = useState('overview'); const [cycle, setCycle] = useState('monthly'); const [reqM, setReqM] = useState(null); const [busy, setBusy] = useState(false); const [payInfo, setPayInfo] = useState(null);
  const st = useAsync(async () => {
    const [sub, inv, pay, ga, reqs, pricing, feats, cats, res, addons, ap] = await Promise.all([
      q(supabase.from('subscriptions').select('*').maybeSingle()), q(supabase.from('saas_invoices').select('*').order('issued_at', { ascending: false })), q(supabase.from('saas_payments').select('*').order('created_at', { ascending: false })),
      q(supabase.from('gym_addons').select('*, addons(name)').order('created_at', { ascending: false })), q(supabase.from('subscription_requests').select('*, plans:target_plan_id(name), addons:target_addon_id(name)').order('created_at', { ascending: false }).limit(20)),
      q(supabase.rpc('public_pricing')), q(supabase.from('features').select('key,name,category_id,is_core,is_globally_enabled').eq('is_core', false).eq('is_globally_enabled', true).order('sort')),
      q(supabase.from('feature_categories').select('*').order('sort')), q(supabase.from('limit_resources').select('*').order('sort')), q(supabase.from('addons').select('*').eq('status', 'active')), q(supabase.from('addon_plans').select('*')),
    ]);
    return { sub, inv, pay, ga, reqs, pricing, feats, cats, res, addons, ap };
  }, [t.data?.version]);

  const info = t.data?.platform || {}; const notice = subscriptionNotice(t.sub);
  const request = async () => {
    setBusy(true);
    try { await q(supabase.rpc('request_subscription_change', { p_kind: reqM.kind, p_plan: reqM.plan?.id || null, p_addon: reqM.addon?.id || null, p_cycle: reqM.cycle || null, p_note: reqM.note || null })); toast('Request sent to ZENTRO support'); setReqM(null); st.reload(); }
    catch (e) { toast(niceError(e)); } finally { setBusy(false); }
  };
  const pay = async (inv) => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('billing-checkout', { body: { invoice_id: inv.id } });
      if (error || data?.error === 'online_payment_not_configured' || !data?.order_id) { setPayInfo(inv); return; }
      await new Promise((ok, no) => { if (window.Razorpay) return ok(); const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = ok; s.onerror = no; document.body.appendChild(s); });
      new window.Razorpay({
        key: data.key_id, amount: data.amount, currency: data.currency, order_id: data.order_id, name: info.name || 'ZENTRO FITNESS', description: `Invoice ${data.invoice}`,
        handler: () => { toast('Payment submitted. Your plan updates as soon as the payment is confirmed.'); setTimeout(() => { st.reload(); t.refresh(); }, 4000); }
      }).open();
    } catch { setPayInfo(inv); } finally { setBusy(false); }
  };

  return (
    <Page eyebrow="Account" title="Subscription and billing">
      <Async state={st}>{(d) => {
        const sub = d.sub; const open = d.inv.filter((i) => i.status === 'open'); const plans = d.pricing.plans;
        const cur = plans.find((p) => p.key === t.sub?.plan_key);
        const addonsFor = d.addons.filter((a) => d.ap.some((x) => x.addon_id === a.id && x.plan_id === sub?.plan_id) && !d.ga.some((g) => g.addon_id === a.id && g.status === 'active'));
        const kindFor = (p) => (p.monthly_price > (cur?.monthly_price ?? 0) ? 'upgrade' : p.monthly_price < (cur?.monthly_price ?? 0) ? 'downgrade' : 'change_plan');
        return (<>
          {notice && <div className={'box ' + notice.tone}>{notice.text}</div>}
          <Tabs tabs={[['overview', 'Overview'], ['usage', 'Usage'], ['features', 'Features'], ['plans', 'Plans and upgrades'], ['billing', `Invoices and payments${open.length ? ` (${open.length} due)` : ''}`]]} value={tab} onChange={setTab} />
          {tab === 'overview' && (<>
            <Panel title={t.sub?.plan_name || 'No plan'} right={t.sub && <StatusBadge status={t.sub.status} />}>
              {sub ? (<div className="fgrid">{[['Billing', sub.billing_cycle], ['Started', fmtD(sub.started_at)], ['Trial ends', sub.trial_ends_at ? fmtD(sub.trial_ends_at) : '—'], ['Renews / ends', sub.current_period_end ? fmtD(sub.current_period_end) : 'No end date'],
              ['Next payment', open[0] ? `${money(open[0].total, open[0].currency)} due ${fmtD(open[0].due_on)}` : 'Nothing due'], ['Payment status', open.length ? (open.some((i) => i.due_on < new Date().toISOString().slice(0, 10)) ? 'Overdue' : 'Invoice open') : 'Up to date'],
              ['Discount', sub.discount_pct > 0 ? `${sub.discount_pct}%` : 'None'], ['Auto renew', sub.auto_renew ? 'Yes' : 'No']].map(([k, v]) => <div key={k}><small className="mut">{k}</small><div>{v}</div></div>)}</div>) : <p className="mut">No subscription on record.</p>}
              {sub?.pending_change_at && <div className="box warn" style={{ marginTop: 12 }}>A plan change is scheduled for {fmtD(sub.pending_change_at)}.</div>}
              <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}><button className="btn sm" onClick={() => setTab('plans')}>Compare plans</button>
                {sub && sub.status !== 'cancelled' && !sub.cancel_at_period_end && <button className="btn sm danger" onClick={() => setReqM({ kind: 'cancel', note: '' })}>Request cancellation</button>}</div>
            </Panel>
            <Panel title="Add-ons">
              <Table rows={d.ga} empty="No add-ons." cols={[{ label: 'Add-on', render: (g) => g.addons?.name }, { label: 'Status', render: (g) => <Badge tone={g.status === 'active' ? 'ok' : ''}>{g.status}</Badge> }, { label: 'Price', render: (g) => `${money(g.price)} / ${g.billing_cycle === 'annual' ? 'year' : 'month'}` }, { label: 'Expires', render: (g) => (g.expires_at ? fmtD(g.expires_at) : 'No expiry') }]} />
              {addonsFor.length > 0 && <div style={{ marginTop: 10 }}><b>Available for your plan</b>{addonsFor.map((a) => <div key={a.id} className="row" style={{ alignItems: 'center', justifyContent: 'space-between', padding: '6px 0' }}><span>{a.name} <span className="mut">{money(a.monthly_price)}/mo</span><div className="mut"><small>{a.description}</small></div></span><button className="btn sm" onClick={() => setReqM({ kind: 'addon', addon: a, cycle: 'monthly', note: '' })}>Request</button></div>)}</div>}
            </Panel>
            <Panel title="Your requests"><Table rows={d.reqs} empty="You have not made any requests." cols={[{ label: 'Request', render: (r) => `${r.kind.replace('_', ' ')}${r.plans?.name ? `: ${r.plans.name}` : ''}${r.addons?.name ? `: ${r.addons.name}` : ''}` }, { label: 'Status', render: (r) => <Badge tone={r.status === 'approved' ? 'ok' : r.status === 'pending' ? 'warn' : ''}>{r.status}</Badge> }, { label: 'Response', render: (r) => r.response || '—' }, { label: 'Date', render: (r) => fmtD(r.created_at) }]} /></Panel>
          </>)}
          {tab === 'usage' && <Panel title="Usage against your plan limits"><Table rowKey="key" rows={d.res.map((r) => ({ ...r, ...t.limits[r.key] }))} cols={[{ label: 'Resource', key: 'name' }, { label: 'Used', render: (r) => (r.unit === 'MB' ? fmtStorage(Number(r.used)) : fmtNum(r.used)) }, { label: 'Allowed', render: (r) => (r.unlimited ? 'Unlimited' : r.unit === 'MB' ? fmtStorage(r.limit) : fmtNum(r.limit)) },
          { label: 'Consumed', render: (r) => (r.unlimited ? '—' : <span style={{ display: 'block', minWidth: 130 }}><Progress value={limitPct(r)} max={100} /><small className="mut">{limitPct(r)}%</small></span>) }, { label: 'Status', render: (r) => <Badge tone={(LEVEL[r.level] || LEVEL.ok)[0]}>{(LEVEL[r.level] || LEVEL.ok)[1]}</Badge> }]} />
            <p className="mut"><small>When a limit is reached you cannot add more of that one thing; everything else keeps working and nothing is deleted. Storage figures refresh every few minutes.</small></p></Panel>}
          {tab === 'features' && d.cats.map((c) => {
            const list = d.feats.filter((f) => f.category_id === c.id); return list.length ? (
              <Panel key={c.id} title={c.name}><div className="fgrid">{list.map((f) => { const src = t.features[f.key]; return (<div key={f.key} className="row" style={{ justifyContent: 'space-between' }}><span className={src ? '' : 'mut'}>{f.name}</span>{src ? <Badge tone="ok">{{ plan: 'Included', addon: 'Add-on', override: 'Granted by ZENTRO' }[src] || 'Included'}</Badge> : <Badge>Not in your plan</Badge>}</div>); })}</div></Panel>) : null;
          })}
          {tab === 'plans' && <Panel title="Compare plans" right={<Tabs tabs={[['monthly', 'Monthly'], ['annual', 'Annual']]} value={cycle} onChange={setCycle} />}>
            <PlanComparison plans={plans} features={d.pricing.features} resources={d.pricing.resources} cycle={cycle} currency={d.pricing.currency} currentKey={t.sub?.plan_key} selectLabel="Request this plan" onSelect={(p) => setReqM({ kind: kindFor(p), plan: p, cycle, note: '' })} />
            <p className="mut"><small>Plan changes are approved by ZENTRO support. Downgrades show you exactly which features and limits are affected first, and none of your data is deleted.</small></p></Panel>}
          {tab === 'billing' && (<>
            <Panel title="Invoices"><Table rows={d.inv} empty="No invoices yet." cols={[{ label: 'Invoice', key: 'number' }, { label: 'Description', render: (i) => (i.lines?.[0]?.description || i.kind) }, { label: 'Period', render: (i) => (i.period_start ? `${fmtD(i.period_start)} to ${fmtD(i.period_end)}` : '—') }, { label: 'Total', render: (i) => money(i.total, i.currency) },
            { label: 'Status', render: (i) => <Badge tone={i.status === 'paid' ? 'ok' : i.status === 'open' ? 'warn' : ''}>{i.status}</Badge> }, { label: 'Due', render: (i) => fmtD(i.due_on) }, { label: '', render: (i) => i.status === 'open' && <button className="btn sm p" disabled={busy} onClick={() => pay(i)}>Pay now</button> }]} /></Panel>
            <Panel title="Payments"><Table rows={d.pay} empty="No payments yet." cols={[{ label: 'Date', render: (p) => fmtDT(p.created_at) }, { label: 'Amount', render: (p) => money(p.amount, p.currency) }, { label: 'Method', key: 'method' }, { label: 'Status', render: (p) => (p.status === 'succeeded' && p.verified ? 'Paid' : p.status === 'succeeded' ? 'Awaiting verification' : p.status.replace('_', ' ')) }, { label: 'Refunded', render: (p) => (p.refunded_amount > 0 ? money(p.refunded_amount) : '—') }]} /></Panel>
          </>)}
          <Modal open={!!reqM} onClose={() => setReqM(null)} title={reqM ? ({ upgrade: 'Request an upgrade', downgrade: 'Request a downgrade', change_plan: 'Request a plan change', addon: 'Request an add-on', cancel: 'Request cancellation' }[reqM.kind]) : ''}>
            {reqM && (<><p>{reqM.plan ? <>Change to <b>{reqM.plan.name}</b> ({money(reqM.cycle === 'annual' ? reqM.plan.annual_price : reqM.plan.monthly_price)} per {reqM.cycle === 'annual' ? 'year' : 'month'}).</> : reqM.addon ? <>Add <b>{reqM.addon.name}</b>.</> : 'Your subscription will be cancelled at the end of the paid period once ZENTRO support confirms.'}</p>
              <label>Note (optional)<textarea rows="3" value={reqM.note} onChange={(e) => setReqM({ ...reqM, note: e.target.value })} /></label>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setReqM(null)}>Cancel</button><button className="btn p" disabled={busy} onClick={request}>{busy ? 'Sending…' : 'Send request'}</button></div></>)}
          </Modal>
          <Modal open={!!payInfo} onClose={() => setPayInfo(null)} title="Pay by bank transfer or UPI">
            {payInfo && (<><p>Invoice <b>{payInfo.number}</b>: <b>{money(payInfo.total, payInfo.currency)}</b></p>
              <div className="box" style={{ whiteSpace: 'pre-wrap' }}>{info.payment_instructions || 'Online payment is not set up yet. Please contact ZENTRO support to arrange payment.'}</div>
              <p className="mut"><small>Quote the invoice number as the payment reference. ZENTRO marks the invoice paid once the money is confirmed. {info.support_email ? `Questions: ${info.support_email}` : ''}</small></p></>)}
          </Modal>
        </>);
      }}</Async>
    </Page>
  );
}
