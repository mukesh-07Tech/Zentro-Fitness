import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Badge, Page, Panel, Table, Tabs, useAsync } from '../../components/ui.jsx';
import { StatusBadge } from '../../components/Gate.jsx';
import { STATUS_LABEL } from '../../lib/entitlements';
import { fmtD } from '../../lib/util';
import { Area, Confirm, Pager, safeTerm, useCanWrite, usePaged, useRpc } from './hq.jsx';

export default function HqSubscriptions() {
  const [tab, setTab] = useState('subs'); const [status, setStatus] = useState(''); const [plan, setPlan] = useState(''); const [search, setSearch] = useState('');
  const [req, setReq] = useState(null); const canWrite = useCanWrite('subscriptions'); const [call, busy] = useRpc(); const [ack, setAck] = useState(false);
  const plans = useAsync(() => q(supabase.from('plans').select('id,name').order('display_order')), []);
  const p = usePaged((from, to) => {
    let b = supabase.from('subscriptions').select('*, gyms!inner(id,name,status), plans!subscriptions_plan_id_fkey(name)', { count: 'exact' }).order('current_period_end', { ascending: true, nullsFirst: false }).range(from, to);
    if (status) b = b.eq('status', status); if (plan) b = b.eq('plan_id', plan);
    if (search.trim()) b = b.ilike('gyms.name', `%${safeTerm(search)}%`);
    return b;
  }, [status, plan, search]);
  const unassigned = useAsync(async () => { const [g, s] = await Promise.all([q(supabase.from('gyms').select('id,name').neq('status', 'archived')), q(supabase.from('subscriptions').select('gym_id'))]); const has = new Set(s.map((x) => x.gym_id)); return g.filter((x) => !has.has(x.id)); }, []);
  const reqs = useAsync(() => q(supabase.from('subscription_requests').select('*, gyms(name), plans:target_plan_id(name), addons:target_addon_id(name)').order('created_at', { ascending: false }).limit(50)), []);
  const pending = (reqs.data || []).filter((r) => r.status === 'pending').length;
  const decide = (approve, response) => call('hq_handle_request', { p_id: req.r.id, p_approve: approve, p_response: response || null, p_ack: ack }, approve ? 'Request approved' : 'Request declined', () => { setReq(null); setAck(false); reqs.reload(); p.reload(); });
  return (
    <Area area="subscriptions"><Page eyebrow="ZENTRO HQ" title="Subscriptions">
      <Tabs tabs={[['subs', 'All subscriptions'], ['requests', `Gym requests${pending ? ` (${pending})` : ''}`]]} value={tab} onChange={setTab} />
      {tab === 'subs' ? (<Panel>
        {unassigned.data?.length > 0 && <div className="box warn" style={{ marginBottom: 12 }}>{unassigned.data.length} gym(s) have no subscription: {unassigned.data.map((g) => <Link key={g.id} to={`/hq/gyms/${g.id}`}>{g.name} </Link>)}</div>}
        <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <input placeholder="Search gym" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan"><option value="">All plans</option>{(plans.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </div>
        {p.error ? <div className="box">{p.error}</div> : <Table rows={p.rows} empty={p.loading ? 'Loading…' : 'No subscriptions match.'} cols={[
          { label: 'Gym', render: (s) => <Link to={`/hq/gyms/${s.gym_id}`}>{s.gyms.name}</Link> }, { label: 'Plan', render: (s) => s.plans?.name }, { label: 'Status', render: (s) => <StatusBadge status={s.status} /> },
          { label: 'Billing', key: 'billing_cycle' }, { label: 'Started', render: (s) => fmtD(s.started_at) }, { label: 'Renewal / end', render: (s) => (s.current_period_end ? fmtD(s.current_period_end) : s.trial_ends_at ? `Trial ends ${fmtD(s.trial_ends_at)}` : 'No end date') },
          { label: 'Discount', render: (s) => (s.discount_pct > 0 ? `${s.discount_pct}%` : '—') }, { label: '', render: (s) => <Link className="btn sm" to={`/hq/gyms/${s.gym_id}`}>Manage</Link> }]} />}
        <Pager p={p} />
      </Panel>) : (<Panel title="Requests from gym admins">
        <Table rows={reqs.data || []} empty={reqs.loading ? 'Loading…' : 'No requests.'} cols={[
          { label: 'Gym', render: (r) => <Link to={`/hq/gyms/${r.gym_id}`}>{r.gyms?.name}</Link> }, { label: 'Request', render: (r) => <>{r.kind.replace('_', ' ')}{r.plans?.name ? `: ${r.plans.name}` : ''}{r.addons?.name ? `: ${r.addons.name}` : ''}{r.billing_cycle ? ` (${r.billing_cycle})` : ''}</> },
          { label: 'Note', render: (r) => r.note || '—' }, { label: 'Status', render: (r) => <Badge tone={r.status === 'approved' ? 'ok' : r.status === 'pending' ? 'warn' : ''}>{r.status}</Badge> }, { label: 'Requested', render: (r) => fmtD(r.created_at) },
          { label: '', render: (r) => r.status === 'pending' && canWrite && <button className="btn sm" onClick={() => { setAck(false); setReq({ r }); }}>Review</button> }]} />
      </Panel>)}
      <Confirm open={!!req} onClose={() => setReq(null)} title="Review request" busy={busy} confirmLabel="Approve and apply" reason="optional" reasonLabel="Message to the gym (required when declining)" onConfirm={(r) => decide(true, r)}>
        {req && (<><p>{req.r.gyms?.name}: <b>{req.r.kind.replace('_', ' ')}</b>{req.r.plans?.name ? ` to ${req.r.plans.name}` : ''}{req.r.addons?.name ? ` (${req.r.addons.name})` : ''}</p>{req.r.note && <p className="mut">&ldquo;{req.r.note}&rdquo;</p>}
          <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />Acknowledge any features lost or limits exceeded (see the gym page for the impact)</label>
          <div className="row" style={{ marginTop: 10 }}><button className="btn danger sm" disabled={busy} onClick={() => { const m = window.prompt('Reason for declining (shown to the gym):'); if (m && m.trim()) decide(false, m.trim()); }}>Decline instead</button></div></>)}
      </Confirm>
    </Page></Area>
  );
}
