import { useEffect, useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { Async, Badge, Page, Panel, Table, Tabs, useAsync } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';
import { Area, useCanWrite, useRpc } from './hq.jsx';

const ROLE_HELP = { owner: 'Everything, including staff and settings', finance: 'Payments, invoices, refunds; read subscriptions and analytics', support: 'Support tickets and announcements; read gyms and users', analyst: 'Read-only analytics, gyms, plans and billing' };

export default function HqSettings() {
  const [tab, setTab] = useState('platform');
  return (
    <Area area="settings"><Page eyebrow="ZENTRO HQ" title="Platform settings and security">
      <Tabs tabs={[['platform', 'Platform'], ['billing', 'Billing and lifecycle'], ['staff', 'Staff and permissions'], ['security', 'Login history']]} value={tab} onChange={setTab} />
      {tab === 'staff' ? <Staff /> : tab === 'security' ? <Security /> : <Settings group={tab} />}
    </Page></Area>
  );
}

function Settings({ group }) {
  const st = useAsync(() => q(supabase.from('platform_settings').select('*')), []);
  const canWrite = useCanWrite('settings'); const [call, busy] = useRpc(); const [v, setV] = useState({});
  useEffect(() => { if (st.data) setV(Object.fromEntries(st.data.map((r) => [r.key, r.value]))); }, [st.data]);
  const save = (key, value) => call('hq_set_setting', { p_key: key, p_value: value }, 'Setting saved', st.reload);
  const set = (k, val) => setV((s) => ({ ...s, [k]: val }));
  const num = (k) => (e) => set(k, e.target.value === '' ? '' : Number(e.target.value));
  const Row = ({ k, label, help, children }) => (<div className="row" style={{ alignItems: 'flex-end', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}><div style={{ flex: 1, minWidth: 220 }}><b>{label}</b>{help && <div className="mut"><small>{help}</small></div>}</div>{children}
    {canWrite && <button className="btn sm p" disabled={busy || v[k] === '' || JSON.stringify(v[k]) === JSON.stringify(st.data?.find((r) => r.key === k)?.value)} onClick={() => save(k, v[k])}>Save</button>}</div>);
  const th = v.usage_thresholds || {}; const info = v.platform_info || {};
  return (<Async state={st}>{() => group === 'platform' ? (
    <Panel title="Platform">
      <Row k="onboarding_mode" label="New gym onboarding" help="Trial: a new gym starts free. Payment: a new gym must pay before plan features unlock."><select disabled={!canWrite} value={v.onboarding_mode || 'trial'} onChange={(e) => set('onboarding_mode', e.target.value)}><option value="trial">Free trial first</option><option value="payment">Payment first</option></select></Row>
      <Row k="gym_approval_required" label="Require approval for new gyms" help="Off: applications are approved automatically."><input type="checkbox" disabled={!canWrite} checked={!!v.gym_approval_required} onChange={(e) => set('gym_approval_required', e.target.checked)} /></Row>
      <Row k="default_trial_days" label="Default trial length (days)" help="Used when a plan has no trial length of its own."><input type="number" min="0" max="365" disabled={!canWrite} value={v.default_trial_days ?? ''} onChange={num('default_trial_days')} style={{ width: 110 }} /></Row>
      <Row k="platform_info" label="Platform information" help="Shown to gyms. Payment instructions appear on their Subscription page for bank or UPI payments.">
        <span style={{ flex: 2, minWidth: 260 }}><input placeholder="Platform name" disabled={!canWrite} value={info.name || ''} onChange={(e) => set('platform_info', { ...info, name: e.target.value })} /><input placeholder="Support email" disabled={!canWrite} value={info.support_email || ''} onChange={(e) => set('platform_info', { ...info, support_email: e.target.value })} />
          <textarea rows="3" placeholder="Payment instructions (bank account, UPI id…)" disabled={!canWrite} value={info.payment_instructions || ''} onChange={(e) => set('platform_info', { ...info, payment_instructions: e.target.value })} /></span></Row>
      <Row k="usage_thresholds" label="Usage warning thresholds (%)" help="Must increase: warning, then high usage, then limit reached (max 100).">
        <span className="row">{[['warning', 'Warning'], ['high', 'High'], ['limit', 'Limit']].map(([k, l]) => <label key={k}>{l}<input type="number" min="1" max="100" disabled={!canWrite} value={th[k] ?? ''} onChange={(e) => set('usage_thresholds', { ...th, [k]: Number(e.target.value) })} style={{ width: 80 }} /></label>)}</span></Row>
    </Panel>) : (
    <Panel title="Billing and subscription lifecycle">
      <Row k="currency" label="Currency" help="ISO code, for example INR."><input disabled={!canWrite} maxLength="3" value={v.currency || ''} onChange={(e) => set('currency', e.target.value.toUpperCase())} style={{ width: 90 }} /></Row>
      <Row k="tax_label" label="Tax label"><input disabled={!canWrite} value={v.tax_label || ''} onChange={(e) => set('tax_label', e.target.value)} style={{ width: 140 }} /></Row>
      <Row k="tax_rate_pct" label="Default tax rate (%)" help="Applied to invoices unless a plan sets its own. Set this to your real tax rate; it ships as 0."><input type="number" min="0" max="100" step="0.01" disabled={!canWrite} value={v.tax_rate_pct ?? ''} onChange={num('tax_rate_pct')} style={{ width: 110 }} /></Row>
      <Row k="renewal_invoice_days" label="Issue renewal invoices (days before period end)"><input type="number" min="0" max="365" disabled={!canWrite} value={v.renewal_invoice_days ?? ''} onChange={num('renewal_invoice_days')} style={{ width: 110 }} /></Row>
      <Row k="past_due_days" label="Past due period (days)" help="After a period ends unpaid the gym stays fully active and is marked Past due for this long."><input type="number" min="0" max="365" disabled={!canWrite} value={v.past_due_days ?? ''} onChange={num('past_due_days')} style={{ width: 110 }} /></Row>
      <Row k="grace_days" label="Grace period (days)" help="Then a Grace period of this length (features still active, warnings shown). After it the subscription expires and plan features are restricted. No data is ever deleted."><input type="number" min="0" max="365" disabled={!canWrite} value={v.grace_days ?? ''} onChange={num('grace_days')} style={{ width: 110 }} /></Row>
      <Row k="proration_policy" label="Proration policy for immediate plan changes" help="None: nothing extra is billed; the new price applies from the next invoice. Prorate: bill or credit the price difference for the unused part of the period. Full: charge the full new price now and start a new period."><select disabled={!canWrite} value={v.proration_policy || 'none'} onChange={(e) => set('proration_policy', e.target.value)}><option value="none">None</option><option value="prorate">Prorate by days remaining</option><option value="full">Charge full price and restart period</option></select></Row>
      <Row k="upgrade_effective" label="Upgrades take effect"><select disabled={!canWrite} value={v.upgrade_effective || 'immediate'} onChange={(e) => set('upgrade_effective', e.target.value)}><option value="immediate">Immediately</option><option value="next_cycle">At the next billing cycle</option></select></Row>
      <Row k="downgrade_effective" label="Downgrades take effect"><select disabled={!canWrite} value={v.downgrade_effective || 'next_cycle'} onChange={(e) => set('downgrade_effective', e.target.value)}><option value="immediate">Immediately</option><option value="next_cycle">At the next billing cycle</option></select></Row>
      <Row k="max_discount_pct_staff" label="Largest discount non-owner staff may apply (%)"><input type="number" min="0" max="100" disabled={!canWrite} value={v.max_discount_pct_staff ?? ''} onChange={num('max_discount_pct_staff')} style={{ width: 110 }} /></Row>
    </Panel>)}</Async>);
}

function Staff() {
  const canWrite = useCanWrite('staff'); const [call, busy] = useRpc(); const [add, setAdd] = useState({ email: '', role: 'support' });
  const st = useAsync(async () => {
    const users = await q(supabase.from('platform_users').select('*').order('created_at'));
    const profiles = users.length ? await q(supabase.from('profiles').select('id,full_name,email').in('id', users.map((u) => u.user_id))) : [];
    const perms = await q(supabase.from('platform_role_permissions').select('*'));
    return { users: users.map((u) => ({ ...u, p: profiles.find((x) => x.id === u.user_id) })), perms };
  }, []);
  const [edit, setEdit] = useState({});
  return (<Async state={st}>{({ users, perms }) => (<>
    <Panel title="Platform staff">
      <Table rowKey="user_id" rows={users} cols={[{ label: 'Name', render: (u) => u.p?.full_name || '—' }, { label: 'Email', render: (u) => u.p?.email || '—' },
        { label: 'Role', render: (u) => (canWrite ? <select value={edit[u.user_id]?.role ?? u.role} onChange={(e) => setEdit({ ...edit, [u.user_id]: { ...edit[u.user_id], role: e.target.value } })}>{Object.keys(ROLE_HELP).map((r) => <option key={r}>{r}</option>)}</select> : u.role) },
        { label: 'Active', render: (u) => (canWrite ? <input type="checkbox" checked={edit[u.user_id]?.active ?? u.is_active} onChange={(e) => setEdit({ ...edit, [u.user_id]: { ...edit[u.user_id], active: e.target.checked } })} /> : u.is_active ? 'Yes' : 'No') },
        { label: '', render: (u) => canWrite && edit[u.user_id] && <button className="btn sm p" disabled={busy} onClick={() => call('hq_set_platform_user', { p_user: u.user_id, p_role: edit[u.user_id].role ?? u.role, p_active: edit[u.user_id].active ?? u.is_active }, 'Staff updated', () => { setEdit({}); st.reload(); })}>Save</button> }]} />
    </Panel>
    {canWrite && <Panel title="Add a staff member">
      <p className="mut"><small>Platform staff are never created through public sign-up. The person signs up and verifies their email first (use the Register your gym form, which creates a gym-less account); then an Owner grants the role here. An account that belongs to a gym cannot be staff.</small></p>
      <div className="row" style={{ flexWrap: 'wrap' }}><input type="email" placeholder="Email address" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} style={{ minWidth: 260 }} />
        <select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}>{Object.keys(ROLE_HELP).map((r) => <option key={r}>{r}</option>)}</select>
        <button className="btn p" disabled={busy || !add.email.trim()} onClick={() => call('hq_grant_platform_role', { p_email: add.email.trim(), p_role: add.role }, 'Role granted', () => { setAdd({ email: '', role: 'support' }); st.reload(); })}>Grant role</button></div>
    </Panel>}
    <Panel title="What each role can do">
      <Table rowKey="role" rows={Object.keys(ROLE_HELP).map((r) => ({ role: r, help: ROLE_HELP[r], read: perms.filter((p) => p.role === r && !p.can_write).map((p) => p.area).join(', ') || '—', write: perms.filter((p) => p.role === r && p.can_write).map((p) => p.area).join(', ') || '—' }))}
        cols={[{ label: 'Role', render: (r) => <Badge>{r.role}</Badge> }, { label: 'Summary', key: 'help' }, { label: 'Can change', key: 'write' }, { label: 'Read only', key: 'read' }]} />
      <p className="mut"><small>These permissions are enforced by the database, not just hidden in this screen.</small></p></Panel></>)}</Async>);
}

function Security() {
  const st = useAsync(async () => {
    const ev = await q(supabase.from('login_events').select('*').order('created_at', { ascending: false }).limit(100));
    const ids = [...new Set(ev.map((e) => e.user_id))];
    const pr = ids.length ? await q(supabase.from('profiles').select('id,full_name,email').in('id', ids)) : [];
    return ev.map((e) => ({ ...e, p: pr.find((x) => x.id === e.user_id) }));
  }, []);
  return (<Panel title="Recent sign-ins (platform-wide)"><Async state={st}>{(rows) => (<Table rowKey="id" rows={rows} empty="No sign-ins recorded yet." cols={[{ label: 'When', render: (e) => fmtDT(e.created_at) }, { label: 'User', render: (e) => e.p?.full_name || e.user_id.slice(0, 8) }, { label: 'Email', render: (e) => e.p?.email || '—' },
    { label: 'Role', render: (e) => (e.is_platform ? <Badge tone="ok">platform {e.role}</Badge> : e.role || '—') }, { label: 'Device', render: (e) => (e.user_agent || '—').slice(0, 70) }]} />)}</Async>
    <p className="mut"><small>One entry is recorded per browser session after sign-in. Failed sign-in attempts and IP addresses are held by the authentication service (Supabase Auth logs) and are not available here.</small></p></Panel>);
}
