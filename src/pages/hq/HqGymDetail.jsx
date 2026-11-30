import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Kpi, Modal, Page, Panel, Progress, Table, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import { StatusBadge } from '../../components/Gate.jsx';
import { fmtD, fmtDT, isoFromLocal } from '../../lib/util';
import { fmtNum, fmtStorage, limitPct, money, STATUS_LABEL } from '../../lib/entitlements';
import { Area, Confirm, useCanWrite, useRpc } from './hq.jsx';

export default function HqGymDetail() {
  const { id } = useParams();
  const [tab, setTab] = useState('overview');
  const st = useAsync(async () => {
    const [d, plans, feats, cats, res, addons] = await Promise.all([
      q(supabase.rpc('hq_gym_detail', { p_gym: id })), q(supabase.from('plans').select('*').order('display_order')), q(supabase.from('features').select('id,key,name,is_core,category_id,is_globally_enabled').order('sort')),
      q(supabase.from('feature_categories').select('*').order('sort')), q(supabase.from('limit_resources').select('*').order('sort')), q(supabase.from('addons').select('*, addon_plans(plan_id)').eq('status', 'active')),
    ]);
    return { d, plans, feats, cats, res, addons };
  }, [id]);
  return (
    <Area area="gyms"><Page eyebrow={<Link to="/hq/gyms">Gyms</Link>} title={st.data?.d.gym?.name || 'Gym'} actions={<button className="btn sm" onClick={st.reload}>Refresh</button>}>
      <Async state={st}>{({ d, plans, feats, cats, res, addons }) => !d.gym ? <div className="box">Gym not found.</div> : (<>
        <div className="kpis">
          <Kpi label="Gym status" value={d.gym.status} />
          <Kpi label="Plan" value={d.subscription?.plan_name || 'None'} sub={d.subscription && STATUS_LABEL[d.subscription.status]} />
          <Kpi label="Clients" value={d.users.clients} /><Kpi label="Trainers" value={d.users.trainers} /><Kpi label="Admins" value={d.users.admins} />
        </div>
        <Tabs tabs={[['overview', 'Overview'], ['subscription', 'Subscription'], ['features', 'Features'], ['limits', 'Limits and usage'], ['addons', 'Add-ons'], ['users', 'Users'], ['billing', 'Billing'], ['history', 'History']]} value={tab} onChange={setTab} />
        {tab === 'overview' && <Overview d={d} reload={st.reload} />}
        {tab === 'subscription' && <Subscription d={d} plans={plans} reload={st.reload} />}
        {tab === 'features' && <FeaturesTab d={d} feats={feats} cats={cats} reload={st.reload} />}
        {tab === 'limits' && <LimitsTab d={d} res={res} reload={st.reload} />}
        {tab === 'addons' && <AddonsTab d={d} addons={addons} reload={st.reload} />}
        {tab === 'users' && <UsersTab gymId={id} />}
        {tab === 'billing' && <BillingTab gymId={id} reload={st.reload} />}
        {tab === 'history' && <HistoryTab d={d} plans={plans} />}
      </>)}</Async>
    </Page></Area>
  );
}

function Overview({ d, reload }) {
  const nav = useNavigate();
  const toast = useToast();
  const g = d.gym; const canWrite = useCanWrite('gyms'); const [call, busy] = useRpc();
  const [f, setF] = useState({ name: g.name, logo_url: g.logo_url || '', legal_name: g.legal_name || '', owner_name: g.owner_name || '', owner_email: g.owner_email || '', owner_phone: g.owner_phone || '', address: g.address || '', city: g.city || '', state: g.state || '', postal_code: g.postal_code || '', gst_number: g.gst_number || '', website: g.website || '' });
  const [target, setTarget] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const handleDeleteGym = async () => {
    setDeleteBusy(true);
    try {
      await q(supabase.rpc('hq_delete_gym', { p_gym: g.id }));
      toast(`Gym ${g.name} and all associated users have been permanently deleted.`);
      setDeleteOpen(false);
      nav('/hq/gyms');
    } catch (e) {
      toast(niceError(e));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <Panel
      title="Gym information"
      right={
        <span className="row" style={{ gap: 8 }}>
          {canWrite && (
            <>
              {g.status === 'active' ? (
                <button className="btn sm danger" onClick={() => setTarget('suspended')}>Suspend gym</button>
              ) : g.status === 'suspended' ? (
                <button className="btn sm" onClick={() => setTarget('active')}>Activate gym</button>
              ) : null}
              <button className="btn sm danger" onClick={() => setDeleteOpen(true)}>Delete gym</button>
            </>
          )}
        </span>
      }
    >
      {g.logo_url && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
          <img src={g.logo_url} alt={g.name} style={{ height: 60, maxWidth: 160, objectFit: 'contain', background: 'var(--bg2)', padding: 6, borderRadius: 6, border: '1px solid var(--line)' }} />
          <span className="mut"><small>Custom gym logo active</small></span>
          {canWrite && <button type="button" className="btn sm danger" disabled={busy} onClick={() => { setF({ ...f, logo_url: '' }); call('hq_update_gym', { p_gym: g.id, p: { ...f, logo_url: '' } }, 'Logo removed', reload); }}>Remove logo</button>}
        </div>
      )}
      <p className="mut"><small>Gym code (used by members to sign up): <b>{g.slug}</b> · registered {fmtD(g.created_at)}{g.suspended_reason ? ` · suspended: ${g.suspended_reason}` : ''}</small></p>
      <form onSubmit={(e) => { e.preventDefault(); call('hq_update_gym', { p_gym: g.id, p: f }, 'Gym updated', reload); }}>
        <div className="fgrid">{[['name', 'Gym name'], ['logo_url', 'Logo URL'], ['legal_name', 'Legal name'], ['owner_name', 'Owner'], ['owner_email', 'Owner email'], ['owner_phone', 'Owner phone'], ['address', 'Address'], ['city', 'City'], ['state', 'State'], ['postal_code', 'Postal code'], ['gst_number', 'GST number'], ['website', 'Website']]
          .map(([k, l]) => <label key={k}>{l}<input value={f[k] || ''} onChange={set(k)} disabled={!canWrite} required={k === 'name'} /></label>)}</div>
        {canWrite && <div className="row" style={{ marginTop: 12 }}><button className="btn p" disabled={busy}>Save changes</button></div>}
      </form>
      <Confirm open={!!target} onClose={() => setTarget(null)} title={target === 'suspended' ? `Suspend ${g.name}?` : `Activate ${g.name}?`} danger={target === 'suspended'} reason={target === 'suspended' ? 'required' : 'optional'} busy={busy}
        confirmLabel={target === 'suspended' ? 'Suspend gym' : 'Activate gym'} onConfirm={(r) => call('hq_set_gym_status', { p_gym: g.id, p_status: target, p_reason: r || null }, 'Gym updated', () => { setTarget(null); reload(); })}>
        <p className="mut">{target === 'suspended' ? 'All users of this gym lose access immediately. Nothing is deleted.' : 'Users regain access immediately.'}</p></Confirm>
      <Confirm
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Permanently delete ${g.name}?`}
        danger
        busy={deleteBusy}
        confirmLabel="Delete Gym & All Users"
        onConfirm={handleDeleteGym}
      >
        <p className="mut" style={{ color: '#ff8a7e', fontSize: '0.9rem' }}>
          <b>Caution:</b> This action cannot be undone. All gym data, membership plans, member accounts, trainer accounts, attendance records, and platform records belonging to <b>{g.name}</b> will be permanently removed.
        </p>
      </Confirm>
    </Panel>
  );
}

function Subscription({ d, plans, reload }) {
  const s = d.subscription; const canWrite = useCanWrite('subscriptions'); const [call, busy] = useRpc();
  const [act, setAct] = useState(null); const [f, setF] = useState({}); const [ack, setAck] = useState(false);
  const planName = (id) => plans.find((p) => p.id === id)?.name || '—';
  const close = () => { setAct(null); setAck(false); };
  const done = () => { close(); reload(); };
  const open = (kind, init = {}) => { setF(init); setAck(false); setAct(kind); };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const preview = useAsync(() => (act === 'change' && f.plan_id ? q(supabase.rpc('preview_plan_change', { p_gym: d.gym.id, p_plan: f.plan_id, p_cycle: f.cycle || null })).catch((e) => ({ error: e.message })) : null), [act, f.plan_id, f.cycle]);
  const pv = preview.data;

  if (!s) return (
    <Panel title="No subscription">
      <p className="mut">This gym has no subscription, so it has no plan features.</p>
      {canWrite ? (<div className="fgrid">
        <label>Plan<select value={f.plan_id || ''} onChange={set('plan_id')}><option value="">Choose…</option>{plans.filter((p) => p.status !== 'archived').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Billing<select value={f.cycle || 'monthly'} onChange={set('cycle')}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
        <label>Start as<select value={f.mode || 'trial'} onChange={set('mode')}><option value="trial">Trial</option><option value="pending_payment">Pending payment</option><option value="active">Active now</option></select></label>
        <div><button className="btn p" disabled={busy || !f.plan_id} onClick={() => call('hq_assign_plan', { p_gym: d.gym.id, p_plan: f.plan_id, p_cycle: f.cycle || 'monthly', p_mode: f.mode || 'trial', p_trial_days: null, p_invoice: false }, 'Plan assigned', reload)}>Assign plan</button></div>
      </div>) : null}
    </Panel>);

  return (<>
    <Panel title="Current subscription" right={<StatusBadge status={s.status} />}>
      <div className="fgrid">{[['Plan', s.plan_name], ['Billing', s.billing_cycle], ['Started', fmtD(s.started_at)], ['Trial ends', fmtD(s.trial_ends_at)], ['Current period', `${fmtD(s.current_period_start)} to ${s.current_period_end ? fmtD(s.current_period_end) : 'no end date'}`],
      ['Next renewal', s.current_period_end ? fmtD(s.current_period_end) : '—'], ['Auto renew', s.auto_renew ? 'Yes' : 'No'], ['Discount', `${s.discount_pct}%${s.discount_reason ? ` (${s.discount_reason})` : ''}`],
      ['Grace ends', fmtD(s.grace_ends_at)], ['Scheduled change', s.pending_change_at ? `${s.pending_plan_id ? planName(s.pending_plan_id) : 'Same plan'}${s.pending_cycle ? ` (${s.pending_cycle})` : ''} on ${fmtD(s.pending_change_at)}` : 'None'],
      ['Cancellation', s.cancel_at_period_end ? 'Ends at period end' : s.cancellation_reason || '—'], ['Features active', s.entitled ? 'Yes' : 'No (restricted to core features)']].map(([k, v]) => <div key={k}><small className="mut">{k}</small><div>{v}</div></div>)}</div>
      {canWrite && (
        <div className="row" style={{ flexWrap: 'wrap', marginTop: 16 }}>
          <button className="btn sm p" onClick={() => open('change', { plan_id: '', cycle: s.billing_cycle, effective: '', reason: '' })}>Change plan</button>
          <button className="btn sm" onClick={() => open('extend', { days: 30, reason: '' })}>Extend</button>
          <button className="btn sm" onClick={() => open('renew', { paid: false, reference: '' })}>Renew</button>
          <button className="btn sm" onClick={() => open('trial', { plan_id: s.plan_id, days: 14 })}>Assign trial</button>
          <button className="btn sm" onClick={() => open('cycle', { cycle: s.billing_cycle === 'monthly' ? 'annual' : 'monthly' })}>Change billing frequency</button>
          <button className="btn sm" onClick={() => open('discount', { pct: s.discount_pct, reason: '' })}>Apply discount</button>
          {['suspended', 'cancelled', 'expired'].includes(s.status) && <button className="btn sm" onClick={() => open('reactivate', { note: '' })}>Reactivate</button>}
          {!['suspended', 'cancelled'].includes(s.status) && <button className="btn sm danger" onClick={() => open('suspend', { reason: '' })}>Suspend</button>}
          {s.status !== 'cancelled' && <button className="btn sm danger" onClick={() => open('cancel', { reason: '', end: true })}>Cancel</button>}
        </div>)}
    </Panel>

    <Modal wide open={act === 'change'} onClose={close} title="Change plan">
      <div className="fgrid">
        <label>New plan<select value={f.plan_id || ''} onChange={set('plan_id')}><option value="">Choose…</option>{plans.filter((p) => p.status !== 'archived').map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === s.plan_id ? ' (current)' : ''} · {money(p.monthly_price, p.currency)}/mo</option>)}</select></label>
        <label>Billing<select value={f.cycle || s.billing_cycle} onChange={set('cycle')}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
        <label>Takes effect<select value={f.effective || ''} onChange={set('effective')}><option value="">Platform default{pv?.effective_default ? ` (${pv.effective_default.replace('_', ' ')})` : ''}</option><option value="immediate">Immediately</option><option value="next_cycle">Next billing cycle</option></select></label>
        <label>Reason<input value={f.reason || ''} onChange={set('reason')} /></label>
      </div>
      {f.plan_id && (preview.loading ? <p className="mut">Calculating impact…</p> : pv?.error ? <div className="box bad">{pv.error}</div> : pv && (
        <div style={{ marginTop: 14 }}>
          <h4>Impact</h4>
          <p><Badge tone={pv.direction === 'upgrade' ? 'ok' : pv.direction === 'downgrade' ? 'warn' : ''}>{pv.direction}</Badge> {pv.current_plan} to {pv.new_plan}: {money(pv.old_price)} to {money(pv.new_price)} per {(f.cycle || s.billing_cycle) === 'annual' ? 'year' : 'month'}. Billing adjustment ({pv.policy} policy): <b>{money(pv.adjustment)}</b>{pv.adjustment < 0 ? ' credit' : ''}.</p>
          <div className="g2">
            <div><b>Features the gym gains ({pv.features_gained.length})</b><div className="mut"><small>{pv.features_gained.map((x) => x.name).join(', ') || 'None'}</small></div></div>
            <div><b>Features the gym loses ({pv.features_lost.length})</b><div className={pv.features_lost.length ? '' : 'mut'}><small>{pv.features_lost.map((x) => x.name).join(', ') || 'None'}</small></div></div>
          </div>
          {pv.limits_exceeded.length > 0 && <div className="box warn" style={{ marginTop: 8 }}><b>Current usage exceeds the new limits:</b> {pv.limits_exceeded.map((x) => `${x.name}: ${fmtNum(x.used)} used, new limit ${fmtNum(x.new_limit)}`).join('; ')}. Existing records are kept; only new additions of these kinds are blocked until usage falls.</div>}
          {pv.requires_acknowledgement && <label className="row" style={{ alignItems: 'center', gap: 8, marginTop: 8 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I understand features will become unavailable or limits exceeded. No data is deleted, and the gym admin is notified.</label>}
        </div>))}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}><button className="btn" onClick={close}>Cancel</button>
        <button className="btn p" disabled={busy || !f.plan_id || !pv || pv.error || (pv.requires_acknowledgement && !ack)} onClick={() => call('hq_change_plan', { p_gym: d.gym.id, p_plan: f.plan_id, p_cycle: f.cycle || null, p_effective: f.effective || null, p_reason: f.reason || null, p_ack: ack }, 'Plan change recorded', done)}>Apply change</button></div>
    </Modal>
    <Confirm open={act === 'extend'} onClose={close} title="Extend subscription" busy={busy} confirmLabel="Extend" disabled={!Number(f.days)} reason="required" onConfirm={(r) => call('hq_extend_subscription', { p_gym: d.gym.id, p_days: Number(f.days), p_reason: r }, 'Subscription extended', done)}>
      <label>Days to add (negative shortens)<input type="number" value={f.days || ''} onChange={set('days')} /></label></Confirm>
    <Confirm open={act === 'renew'} onClose={close} title="Renew subscription" busy={busy} confirmLabel="Issue renewal" disabled={f.paid && !(f.reference || '').trim()} onConfirm={() => call('hq_renew_subscription', { p_gym: d.gym.id, p_mark_paid: !!f.paid, p_reference: f.reference || null }, 'Renewal invoice issued', done)}>
      <p className="mut">Issues the renewal invoice now. If you already received the money, record it as a verified payment.</p>
      <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} />Payment already received</label>
      {f.paid && <label>Payment reference (bank or UPI reference)<input value={f.reference || ''} onChange={set('reference')} /></label>}</Confirm>
    <Confirm open={act === 'trial'} onClose={close} title="Assign trial" busy={busy} confirmLabel="Start trial" onConfirm={() => call('hq_assign_trial', { p_gym: d.gym.id, p_plan: f.plan_id, p_days: Number(f.days) }, 'Trial assigned', done)}>
      <div className="fgrid"><label>Plan<select value={f.plan_id || ''} onChange={set('plan_id')}>{plans.filter((p) => p.status !== 'archived').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Trial days<input type="number" min="1" max="365" value={f.days || ''} onChange={set('days')} /></label></div>
      <p className="mut"><small>Restarts the subscription as a trial and replaces the current status.</small></p></Confirm>
    <Confirm open={act === 'cycle'} onClose={close} title="Change billing frequency" busy={busy} confirmLabel="Change" onConfirm={() => call('hq_set_billing_cycle', { p_gym: d.gym.id, p_cycle: f.cycle }, 'Billing frequency updated', done)}>
      <label>Bill<select value={f.cycle || ''} onChange={set('cycle')}><option value="monthly">Monthly</option><option value="annual">Annually</option></select></label><p className="mut"><small>Takes effect at the next renewal if a paid period is running.</small></p></Confirm>
    <Confirm open={act === 'discount'} onClose={close} title="Apply discount" busy={busy} confirmLabel="Apply" reason="required" onConfirm={(r) => call('hq_apply_discount', { p_gym: d.gym.id, p_pct: Number(f.pct), p_reason: r }, 'Discount applied', done)}>
      <label>Discount on future invoices (%)<input type="number" min="0" max="100" step="0.01" value={f.pct ?? ''} onChange={set('pct')} /></label><p className="mut"><small>Staff roles can apply discounts up to the limit set in Settings.</small></p></Confirm>
    <Confirm open={act === 'reactivate'} onClose={close} title="Reactivate subscription" busy={busy} confirmLabel="Reactivate" onConfirm={() => call('hq_reactivate_subscription', { p_gym: d.gym.id, p_note: null }, 'Subscription reactivated', done)}>
      <p className="mut">If the paid period has ended, a renewal invoice is issued and the gym stays in Pending payment until it is paid.</p></Confirm>
    <Confirm open={act === 'suspend'} onClose={close} title="Suspend subscription" danger busy={busy} confirmLabel="Suspend" reason="required" onConfirm={(r) => call('hq_suspend_subscription', { p_gym: d.gym.id, p_reason: r }, 'Subscription suspended', done)}>
      <p className="mut">The gym keeps its data and the core features, and loses all plan features until reactivated.</p></Confirm>
    <Confirm open={act === 'cancel'} onClose={close} title="Cancel subscription" danger busy={busy} confirmLabel="Cancel subscription" reason="required" reasonLabel="Cancellation reason" onConfirm={(r) => call('hq_cancel_subscription', { p_gym: d.gym.id, p_reason: r, p_at_period_end: !!f.end }, 'Subscription cancelled', done)}>
      <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!f.end} onChange={(e) => setF({ ...f, end: e.target.checked })} />Let the paid period run out first</label>
      <p className="mut"><small>Open invoices are voided on immediate cancellation. No data is deleted.</small></p></Confirm>
  </>);
}

function FeaturesTab({ d, feats, cats, reload }) {
  const canWrite = useCanWrite('features'); const [call, busy] = useRpc();
  const [m, setM] = useState(null); const [search, setSearch] = useState(''); const [restore, setRestore] = useState(null);
  const ovBy = useMemo(() => new Map(d.overrides.map((o) => [o.feature_id, o])), [d.overrides]);
  const rows = feats.filter((f) => !f.is_core && (!search || (f.name + f.key).toLowerCase().includes(search.toLowerCase())));
  const apply = () => call('hq_set_feature_override', { p_gym: d.gym.id, p_feature: m.f.id, p_enabled: m.enabled, p_reason: m.reason, p_starts: isoFromLocal(m.starts), p_expires: isoFromLocal(m.expires) }, 'Override saved', () => { setM(null); reload(); });
  const srcLabel = { plan: 'Plan', addon: 'Add-on', override: 'Override', core: 'Core' };
  return (
    <Panel title="Effective features" right={canWrite && d.overrides.length > 0 && <button className="btn sm" onClick={() => setRestore({ all: true })}>Restore all plan defaults</button>}>
      <p className="mut"><small>Order of precedence: platform switch, then gym override, then plan or paid add-on (only while the subscription is in good standing). Core features are always on.</small></p>
      <input placeholder="Filter features" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 8 }} />
      {cats.map((c) => {
        const list = rows.filter((f) => f.category_id === c.id); return !list.length ? null : (
          <div key={c.id} style={{ marginBottom: 14 }}><b>{c.name}</b>
            <Table rowKey="id" rows={list} cols={[
              { label: 'Feature', render: (f) => <>{f.name}{!f.is_globally_enabled && <> <Badge tone="bad">off platform-wide</Badge></>}</> },
              { label: 'Access', render: (f) => (d.features[f.key] ? <Badge tone="ok">Yes: {srcLabel[d.features[f.key]]}</Badge> : <Badge>No</Badge>) },
              { label: 'Override', render: (f) => { const o = ovBy.get(f.id); return o ? <span>{o.enabled ? 'Enabled' : 'Disabled'}{o.expires_at ? ` until ${fmtD(o.expires_at)}` : ''}<div className="mut"><small>{o.reason}</small></div></span> : <span className="mut">None</span>; } },
              {
                label: '', render: (f) => canWrite && f.is_globally_enabled && (
                  <span className="row" style={{ flexWrap: 'wrap' }}>
                    <button className="btn sm" onClick={() => setM({ f, enabled: true, reason: '', starts: '', expires: '' })}>Enable</button>
                    <button className="btn sm" onClick={() => setM({ f, enabled: false, reason: '', starts: '', expires: '' })}>Disable</button>
                    {ovBy.get(f.id) && <button className="btn sm" onClick={() => setM({ f, extend: ovBy.get(f.id), expires: '' })}>Extend</button>}
                    {ovBy.get(f.id) && <button className="btn sm" onClick={() => setRestore({ f })}>Restore default</button>}
                  </span>)
              }]} /></div>);
      })}
      <Modal open={!!m} onClose={() => setM(null)} title={m?.extend ? `Extend access: ${m.f.name}` : m ? `${m.enabled ? 'Enable' : 'Disable'} ${m.f.name} for this gym` : ''}>
        {m && (m.extend ? (<>
          <label>New expiry (blank = no expiry)<input type="datetime-local" value={m.expires} onChange={(e) => setM({ ...m, expires: e.target.value })} /></label>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
            <button className="btn p" disabled={busy} onClick={() => call('hq_extend_feature_override', { p_id: m.extend.id, p_expires: isoFromLocal(m.expires) }, 'Access extended', () => { setM(null); reload(); })}>Extend</button></div></>) : (<>
              <label>Reason (required)<textarea rows="2" value={m.reason} onChange={(e) => setM({ ...m, reason: e.target.value })} /></label>
              <div className="fgrid"><label>Starts (blank = now)<input type="datetime-local" value={m.starts} onChange={(e) => setM({ ...m, starts: e.target.value })} /></label><label>Expires (blank = until restored)<input type="datetime-local" value={m.expires} onChange={(e) => setM({ ...m, expires: e.target.value })} /></label></div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button className="btn" onClick={() => setM(null)}>Cancel</button><button className="btn p" disabled={busy || !m.reason.trim()} onClick={apply}>Save override</button></div></>))}
      </Modal>
      <Confirm open={!!restore} onClose={() => setRestore(null)} title={restore?.all ? 'Restore all plan defaults?' : `Restore default for ${restore?.f?.name}?`} confirmLabel="Restore" busy={busy}
        onConfirm={() => call('hq_restore_feature_defaults', { p_gym: d.gym.id, p_feature: restore.all ? null : restore.f.id }, 'Defaults restored', () => { setRestore(null); reload(); })}>
        <p className="mut">{restore?.all ? 'Every gym-specific override is revoked.' : 'This override is revoked.'} The gym falls back to its plan and add-ons. The override history stays in the audit log.</p></Confirm>
    </Panel>
  );
}

function LimitsTab({ d, res, reload }) {
  const canWrite = useCanWrite('features'); const [call, busy] = useRpc(); const [m, setM] = useState(null);
  return (<>
    <Panel title="Usage against limits">
      <Table rowKey="key" rows={res.map((r) => ({ ...r, ...d.usage[r.key] }))} cols={[
        { label: 'Resource', key: 'name' },
        { label: 'Used', render: (r) => (r.unit === 'MB' ? fmtStorage(Number(r.used)) : fmtNum(r.used)) },
        { label: 'Limit', render: (r) => (r.unlimited ? 'Unlimited' : r.unit === 'MB' ? fmtStorage(r.limit) : fmtNum(r.limit)) },
        { label: 'Source', render: (r) => ({ plan: 'Plan', override: 'Gym override', none: 'Not set', not_entitled: 'Subscription not active' }[r.source] || r.source) },
        { label: 'Consumed', render: (r) => (r.unlimited ? '—' : <span style={{ display: 'block', minWidth: 120 }}><Progress value={limitPct({ used: Number(r.used), limit: r.limit })} max={100} /><small className="mut">{limitPct({ used: Number(r.used), limit: r.limit })}%</small></span>) },
        { label: '', render: (r) => canWrite && <button className="btn sm" onClick={() => setM({ r, unlimited: false, limit: r.limit ?? 0, reason: '', expires: '' })}>Set custom limit</button> }]} />
      <p className="mut"><small>Storage is refreshed every few minutes. Add-ons that grant extra capacity are included in the limit shown.</small></p>
    </Panel>
    <Panel title="Gym-specific limits">
      <Table rows={d.limit_overrides} empty="No custom limits. This gym uses its plan limits." cols={[{ label: 'Resource', render: (o) => res.find((r) => r.key === o.resource)?.name || o.resource }, { label: 'Limit', render: (o) => (o.unlimited ? 'Unlimited' : fmtNum(o.limit)) }, { label: 'Reason', key: 'reason' }, { label: 'Expires', render: (o) => (o.expires_at ? fmtD(o.expires_at) : 'Never') },
      { label: '', render: (o) => canWrite && <button className="btn sm danger" onClick={() => call('hq_revoke_limit_override', { p_id: o.id }, 'Custom limit removed', reload)}>Remove</button> }]} />
    </Panel>
    <Modal open={!!m} onClose={() => setM(null)} title={m ? `Custom limit: ${m.r.name}` : ''}>
      {m && (<>
        <div className="fgrid"><label>Mode<select value={m.unlimited ? 'u' : 'f'} onChange={(e) => setM({ ...m, unlimited: e.target.value === 'u' })}><option value="f">Fixed</option><option value="u">Unlimited</option></select></label>
          <label>Limit<input type="number" min="0" disabled={m.unlimited} value={m.unlimited ? '' : m.limit} onChange={(e) => setM({ ...m, limit: e.target.value })} /></label>
          <label>Expires (optional)<input type="datetime-local" value={m.expires} onChange={(e) => setM({ ...m, expires: e.target.value })} /></label></div>
        <label>Reason (required)<textarea rows="2" value={m.reason} onChange={(e) => setM({ ...m, reason: e.target.value })} /></label>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
          <button className="btn p" disabled={busy || !m.reason.trim() || (!m.unlimited && m.limit === '')} onClick={() => call('hq_set_limit_override', { p_gym: d.gym.id, p_resource: m.r.key, p_limit: m.unlimited ? null : Number(m.limit), p_unlimited: m.unlimited, p_reason: m.reason, p_expires: isoFromLocal(m.expires) }, 'Custom limit saved', () => { setM(null); reload(); })}>Save</button></div></>)}
    </Modal>
  </>);
}

function AddonsTab({ d, addons, reload }) {
  const canWrite = useCanWrite('subscriptions'); const [call, busy] = useRpc(); const [m, setM] = useState(null); const [cancel, setCancel] = useState(null);
  const planId = d.subscription?.plan_id;
  const have = new Set(d.addons.filter((a) => a.status === 'active').map((a) => a.name));
  const eligible = addons.filter((a) => a.addon_plans.some((p) => p.plan_id === planId) && !have.has(a.name));
  return (<>
    <Panel title="Add-ons" right={canWrite && <button className="btn sm p" disabled={!eligible.length} onClick={() => setM({ addon: eligible[0]?.id, cycle: 'monthly', expires: '', price: '' })}>Add add-on</button>}>
      <Table rows={d.addons} empty="No add-ons." cols={[{ label: 'Add-on', key: 'name' }, { label: 'Status', render: (a) => <Badge tone={a.status === 'active' ? 'ok' : ''}>{a.status}</Badge> }, { label: 'Price', render: (a) => `${money(a.price)} / ${a.cycle === 'annual' ? 'year' : 'month'}` }, { label: 'Expires', render: (a) => (a.expires_at ? fmtD(a.expires_at) : 'No expiry') },
      { label: '', render: (a) => canWrite && a.status === 'active' && <button className="btn sm danger" onClick={() => setCancel(a)}>Cancel</button> }]} />
      {!eligible.length && <p className="mut"><small>No further add-ons are available for this gym&apos;s plan.</small></p>}
    </Panel>
    <Modal open={!!m} onClose={() => setM(null)} title="Add an add-on">
      {m && (<><div className="fgrid"><label>Add-on<select value={m.addon} onChange={(e) => setM({ ...m, addon: e.target.value })}>{eligible.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>Billing<select value={m.cycle} onChange={(e) => setM({ ...m, cycle: e.target.value })}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
        <label>Price override (blank = list price)<input type="number" min="0" step="0.01" value={m.price} onChange={(e) => setM({ ...m, price: e.target.value })} /></label>
        <label>Expires (optional)<input type="datetime-local" value={m.expires} onChange={(e) => setM({ ...m, expires: e.target.value })} /></label></div>
        <p className="mut"><small>The add-on is active immediately and invoiced now, then included in each renewal invoice until cancelled or expired.</small></p>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
          <button className="btn p" disabled={busy || !m.addon} onClick={() => call('hq_assign_addon', { p_gym: d.gym.id, p_addon: m.addon, p_cycle: m.cycle, p_expires: isoFromLocal(m.expires), p_price: m.price === '' ? null : Number(m.price), p_invoice: true }, 'Add-on activated', () => { setM(null); reload(); })}>Activate</button></div></>)}
    </Modal>
    <Confirm open={!!cancel} onClose={() => setCancel(null)} title={`Cancel ${cancel?.name}?`} danger reason="required" busy={busy} confirmLabel="Cancel add-on" onConfirm={(r) => call('hq_cancel_gym_addon', { p_id: cancel.id, p_reason: r }, 'Add-on cancelled', () => { setCancel(null); reload(); })}>
      <p className="mut">Features and capacity granted by this add-on end immediately.</p></Confirm>
  </>);
}

function UsersTab({ gymId }) {
  const st = useAsync(() => q(supabase.from('user_roles').select('user_id, role, profiles!inner(full_name, email, approval_status)').eq('gym_id', gymId).order('role')), [gymId]);
  return <Panel title="Users of this gym"><Table rowKey="user_id" rows={st.data || []} empty={st.loading ? 'Loading…' : 'No users.'} cols={[{ label: 'Name', render: (r) => r.profiles.full_name }, { label: 'Email', render: (r) => r.profiles.email }, { label: 'Role', key: 'role' }, { label: 'Account', render: (r) => r.profiles.approval_status }]} />
    <p className="mut"><small>To activate or deactivate individual accounts use <Link to="/hq/users">Users</Link>.</small></p></Panel>;
}

function BillingTab({ gymId, reload }) {
  const canWrite = useCanWrite('billing'); const [call, busy] = useRpc(); const [pay, setPay] = useState(null); const [voidI, setVoidI] = useState(null);
  const inv = useAsync(() => q(supabase.from('saas_invoices').select('*').eq('gym_id', gymId).order('issued_at', { ascending: false })), [gymId]);
  const pays = useAsync(() => q(supabase.from('saas_payments').select('*').eq('gym_id', gymId).order('created_at', { ascending: false })), [gymId]);
  const refresh = () => { inv.reload(); pays.reload(); reload(); };
  return (<>
    <Panel title="Invoices"><Table rows={inv.data || []} empty={inv.loading ? 'Loading…' : 'No invoices yet.'} cols={[{ label: 'Number', key: 'number' }, { label: 'Type', key: 'kind' }, { label: 'Total', render: (i) => money(i.total, i.currency) }, { label: 'Status', render: (i) => <Badge tone={i.status === 'paid' ? 'ok' : i.status === 'open' ? 'warn' : ''}>{i.status}</Badge> }, { label: 'Issued', render: (i) => fmtD(i.issued_at) }, { label: 'Due', render: (i) => fmtD(i.due_on) },
    { label: '', render: (i) => canWrite && i.status === 'open' && <span className="row"><button className="btn sm" onClick={() => setPay({ i, amount: i.total, method: 'bank_transfer', reference: '' })}>Record payment</button><button className="btn sm danger" onClick={() => setVoidI(i)}>Void</button></span> }]} /></Panel>
    <Panel title="Payments"><Table rows={pays.data || []} empty={pays.loading ? 'Loading…' : 'No payments yet.'} cols={[{ label: 'Date', render: (p) => fmtDT(p.created_at) }, { label: 'Amount', render: (p) => money(p.amount, p.currency) }, { label: 'Method', render: (p) => p.method }, { label: 'Status', render: (p) => (p.status === 'succeeded' && !p.verified ? 'Unverified' : p.status) }, { label: 'Reference', render: (p) => p.gateway_payment_id || p.gateway_order_id || '—' }]} />
      <p className="mut"><small>Only verified, succeeded payments count as collected revenue. Refunds are recorded in Payments and revenue.</small></p></Panel>
    <Modal open={!!pay} onClose={() => setPay(null)} title={pay ? `Record payment for ${pay.i.number}` : ''}>
      {pay && (<><div className="fgrid"><label>Amount received<input type="number" min="0" step="0.01" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
        <label>Method<select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="other">Other</option></select></label>
        <label className="wide">Reference (required)<input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></label></div>
        <p className="mut"><small>You are confirming the money has actually been received. The invoice is marked paid only when verified payments cover its total.</small></p>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setPay(null)}>Cancel</button>
          <button className="btn p" disabled={busy || !pay.reference.trim() || !Number(pay.amount)} onClick={() => call('hq_record_payment', { p_invoice: pay.i.id, p_amount: Number(pay.amount), p_method: pay.method, p_reference: pay.reference, p_note: null }, 'Payment recorded', () => { setPay(null); refresh(); })}>Record verified payment</button></div></>)}
    </Modal>
    <Confirm open={!!voidI} onClose={() => setVoidI(null)} title={`Void ${voidI?.number}?`} danger reason="required" busy={busy} confirmLabel="Void invoice" onConfirm={(r) => call('hq_void_invoice', { p_invoice: voidI.id, p_reason: r }, 'Invoice voided', () => { setVoidI(null); refresh(); })}><p className="mut">A voided invoice cannot be paid.</p></Confirm>
  </>);
}

function HistoryTab({ d, plans }) {
  const nm = (id) => plans.find((p) => p.id === id)?.name;
  return <Panel title="Subscription history (append-only)"><Table rowKey="created_at" rows={d.history} empty="No history." cols={[{ label: 'When', render: (h) => fmtDT(h.created_at) }, { label: 'Event', render: (h) => h.event.replace(/_/g, ' ') },
  { label: 'Status', render: (h) => (h.from_status || h.to_status ? `${h.from_status || '—'} to ${h.to_status || '—'}` : '—') },
  { label: 'Details', render: (h) => [h.details?.direction, h.details?.reason, h.details?.days && `${h.details.days} days`, h.details?.invoice && `invoice ${h.details.invoice}`, h.details?.cycle, h.details?.to && nm(h.details.to)].filter(Boolean).join(' · ') || '—' }]} /></Panel>;
}
