import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { ActionMenu, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { StatusBadge } from '../../components/Gate.jsx';
import { fmtD } from '../../lib/util';
import { Area, Confirm, Pager, safeTerm, useCanWrite, usePaged, useRpc } from './hq.jsx';

const subOf = (g) => (Array.isArray(g.subscriptions) ? g.subscriptions[0] : g.subscriptions);

export default function HqGyms() {
  const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [plan, setPlan] = useState('');
  const [reg, setReg] = useState(false); const [created, setCreated] = useState(null); const [target, setTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const canWrite = useCanWrite('gyms'); const [call, busy] = useRpc(); const toast = useToast();
  const plans = useAsync(() => q(supabase.from('plans').select('id,name,status').neq('status', 'archived').order('display_order')), []);
  const ids = useAsync(() => (plan ? q(supabase.from('subscriptions').select('gym_id').eq('plan_id', plan)).then((r) => r.map((x) => x.gym_id)) : null), [plan]);
  const p = usePaged((from, to) => {
    let b = supabase.from('gyms').select('*, subscriptions(status, current_period_end, plans!subscriptions_plan_id_fkey(name))', { count: 'exact' }).order('created_at', { ascending: false }).range(from, to);
    if (status) b = b.eq('status', status);
    if (search.trim()) b = b.or(`name.ilike.%${safeTerm(search)}%,owner_email.ilike.%${safeTerm(search)}%,city.ilike.%${safeTerm(search)}%`);
    if (plan) b = b.in('id', ids.data?.length ? ids.data : ['00000000-0000-0000-0000-000000000000']);
    return b;
  }, [search, status, plan, ids.data]);

  const [f, setF] = useState({ mode: 'trial', billing_cycle: 'monthly' });
  const setv = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const register = async (e) => {
    e.preventDefault();
    const r = await call('hq_create_gym', { p: { ...f, copy_library: !!f.copy_library } }, 'Gym registered');
    if (r && r !== true) { setCreated({ ...r, email: f.owner_email, name: f.name }); setReg(false); p.reload(); }
  };
  const link = created ? `${location.origin}/app/#/gym-setup` : '';
  const hasFilters = Boolean(search || status || plan);
  const resetFilters = () => { setSearch(''); setStatus(''); setPlan(''); };

  return (
    <Area area="gyms"><Page eyebrow="ZENTRO HQ" title="Gyms" actions={canWrite && <button className="btn p sm" onClick={() => { setF({ mode: 'trial', billing_cycle: 'monthly' }); setReg(true); }}>Register gym</button>}>
      <Panel>
        <div className="filter-bar" style={{ marginBottom: 12 }}>
          <input placeholder="Search name, owner email or city" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 220 }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['active', 'suspended', 'archived', 'pending'].map((s) => <option key={s}>{s}</option>)}</select>
          <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan"><option value="">All plans</option>{(plans.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {hasFilters && <button type="button" className="btn sm" onClick={resetFilters}>Reset</button>}
        </div>
        {p.error ? <div className="box">{p.error}</div> : (
          <Table rows={p.rows} empty={p.loading ? 'Loading…' : 'No gyms match.'} cols={[
            { label: 'Gym', render: (g) => <><Link to={`/hq/gyms/${g.id}`}><b>{g.name}</b></Link><div className="mut"><small>code: {g.slug}</small></div></> },
            { label: 'Owner', render: (g) => <>{g.owner_name || '—'}<div className="mut"><small>{g.owner_email}</small></div></> },
            { label: 'Gym status', render: (g) => <Badge tone={g.status === 'active' ? 'ok' : 'bad'}>{g.status}</Badge> },
            { label: 'Plan', render: (g) => subOf(g)?.plans?.name || '—' },
            { label: 'Subscription', render: (g) => (subOf(g) ? <StatusBadge status={subOf(g).status} /> : '—') },
            { label: 'Renews', render: (g) => fmtD(subOf(g)?.current_period_end) },
            { label: 'Registered', render: (g) => fmtD(g.created_at) },
            { label: '', render: (g) => <span className="row" style={{ gap: 6 }}>
              <Link className="btn sm" to={`/hq/gyms/${g.id}`}>Open</Link>
              {canWrite && (
                <ActionMenu
                  items={[
                    g.status === 'active'
                      ? { label: 'Suspend gym', danger: true, onClick: () => setTarget({ g, to: 'suspended' }) }
                      : { label: 'Activate gym', onClick: () => setTarget({ g, to: 'active' }) },
                    { label: 'Delete gym', danger: true, onClick: () => setDeleteTarget(g) }
                  ]}
                />
              )}
            </span> }]} />)}
        <Pager p={p} />
      </Panel>

      <Modal wide open={reg} onClose={() => setReg(false)} title="Register a gym">
        <form onSubmit={register}>
          <div className="fgrid">
            <label>Gym name<input required value={f.name || ''} onChange={setv('name')} /></label>
            <label>Gym code (optional)<input value={f.slug || ''} onChange={setv('slug')} placeholder="auto from name" /></label>
            <label>Owner name<input value={f.owner_name || ''} onChange={setv('owner_name')} /></label>
            <label>Owner email<input type="email" required value={f.owner_email || ''} onChange={setv('owner_email')} /></label>
            <label>Owner phone<input value={f.owner_phone || ''} onChange={setv('owner_phone')} /></label>
            <label>City<input value={f.city || ''} onChange={setv('city')} /></label>
            <label>Plan<select required value={f.plan_id || ''} onChange={setv('plan_id')}><option value="">Choose…</option>{(plans.data || []).filter((x) => x.status !== 'archived').map((x) => <option key={x.id} value={x.id}>{x.name}{x.status !== 'active' ? ` (${x.status})` : ''}</option>)}</select></label>
            <label>Billing<select value={f.billing_cycle} onChange={setv('billing_cycle')}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
            <label>Start as<select value={f.mode} onChange={setv('mode')}><option value="trial">Free trial</option><option value="pending_payment">Pending payment (invoice issued)</option><option value="active">Active now (complimentary or paid offline)</option></select></label>
            {f.mode === 'trial' && <label>Trial days (blank = plan default)<input type="number" min="1" value={f.trial_days || ''} onChange={setv('trial_days')} /></label>}
            <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!f.copy_library} onChange={(e) => setF({ ...f, copy_library: e.target.checked })} />Copy starter exercise and verified food library</label>
          </div>
          <p className="mut"><small>The owner signs up at Register your gym, then enters the invite code you receive here. Codes are bound to the owner email and expire in 14 days.</small></p>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => setReg(false)}>Cancel</button><button className="btn p" disabled={busy}>{busy ? 'Registering…' : 'Register gym'}</button></div>
        </form>
      </Modal>
      <Modal open={!!created} onClose={() => setCreated(null)} title="Gym registered">
        {created && (<>
          <p><b>{created.name}</b> is created. Send the owner these steps:</p>
          <ol><li>Sign up at <b>{location.origin}/app/#/register/gym</b> using <b>{created.email}</b> and verify the email.</li><li>Sign in, open <b>I have an invite code</b>, and enter:</li></ol>
          <div className="box" style={{ wordBreak: 'break-all', fontFamily: 'monospace' }}>{created.invite_code}</div>
          <div className="row" style={{ marginTop: 12 }}><button className="btn sm" onClick={() => navigator.clipboard?.writeText(created.invite_code).then(() => toast('Code copied'))}>Copy code</button><a className="btn sm" href={link}>{link}</a></div>
          <p className="mut"><small>This code is shown once. Keep it private.</small></p>
        </>)}
      </Modal>
      <Confirm open={!!target} onClose={() => setTarget(null)} title={target?.to === 'suspended' ? `Suspend ${target?.g.name}?` : `Activate ${target?.g.name}?`} danger={target?.to === 'suspended'}
        reason={target?.to === 'suspended' ? 'required' : 'optional'} confirmLabel={target?.to === 'suspended' ? 'Suspend gym' : 'Activate gym'} busy={busy}
        onConfirm={(reason) => call('hq_set_gym_status', { p_gym: target.g.id, p_status: target.to, p_reason: reason || null }, 'Gym updated', () => { setTarget(null); p.reload(); })}>
        <p className="mut">{target?.to === 'suspended' ? 'Every user of this gym is signed out of its data immediately. Nothing is deleted. You can reactivate at any time.' : 'Users of this gym regain access immediately.'}</p>
      </Confirm>
      <Confirm
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={`Permanently delete ${deleteTarget?.name}?`}
        danger
        busy={busy}
        confirmLabel="Delete Gym & All Users"
        onConfirm={async () => {
          try {
            await q(supabase.rpc('hq_delete_gym', { p_gym: deleteTarget.id }));
            toast(`Gym ${deleteTarget.name} and all its users have been permanently deleted.`);
            setDeleteTarget(null);
            p.reload();
          } catch (e) {
            toast(niceError(e));
          }
        }}
      >
        <p className="mut" style={{ color: '#ff8a7e', fontSize: '0.88rem' }}>
          <b>Caution:</b> This action cannot be undone. All gym data, membership plans, member accounts, trainer accounts, attendance records, and platform records belonging to <b>{deleteTarget?.name}</b> will be permanently removed.
        </p>
      </Confirm>
    </Page></Area>
  );
}
