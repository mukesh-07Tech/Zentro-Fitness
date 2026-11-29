import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { fmtD, inr, todayStr } from '../../lib/util';

export default function Membership() {
  const { user } = useAuth();
  const st = useAsync(async () => ({ mine: await q(supabase.from('client_memberships').select('*,plan:membership_plans(name)').eq('client_id', user.id).order('ends_on', { ascending: false })), plans: await q(supabase.from('membership_plans').select('*').eq('is_active', true).order('price_inr')) }), [user.id]);
  return (
    <Page eyebrow="Client" title="Membership">
      <Async state={st}>{(d) => { const cur = d.mine[0]; const active = cur && cur.ends_on >= todayStr();
        return (<>
          <Panel title="Current membership">{cur ? <p><b>{cur.plan?.name}</b> <Badge tone={active ? 'ok' : 'bad'}>{active ? 'active' : 'expired'}</Badge><br />{fmtD(cur.starts_on)} to {fmtD(cur.ends_on)}</p> : <p className="mut">No membership yet. Pick a plan below and the front desk will set it up.</p>}</Panel>
          <Panel title="History"><Table rows={d.mine} empty="No past memberships." cols={[{ label: 'Plan', render: (m) => m.plan?.name }, { label: 'From', render: (m) => fmtD(m.starts_on) }, { label: 'To', render: (m) => fmtD(m.ends_on) }, { label: 'Status', key: 'status' }]} /></Panel>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(250px,1fr))' }}>{d.plans.map((p) => (
            <div className="card" key={p.id}><div className="b"><h3>{p.name}</h3><div className="price" style={{ fontFamily: 'var(--hd)', fontStyle: 'italic', fontSize: '1.6rem' }}>{inr(p.price_inr)} <small>/ {p.duration_days} days</small></div><ul className="ticks">{(p.benefits || []).map((b) => <li key={b}>{b}</li>)}</ul><p className="mut">{(p.facilities || []).join(' · ')}</p></div></div>))}</div>
          <p className="legend">To join or renew, visit the front desk or contact the gym. Payments are recorded by staff.</p></>); }}</Async>
    </Page>
  );
}
