import { useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { Modal, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';
import { downloadCsv } from '../../lib/exports';
import { Area, GymLink, Pager, safeTerm, usePaged } from './hq.jsx';

export default function HqAudit() {
  const [action, setAction] = useState(''); const [gym, setGym] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [open, setOpen] = useState(null);
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name').order('name')), []);
  const build = (a, b) => { let x = supabase.from('audit_logs').select('*, gyms(name)', { count: 'exact' }).order('created_at', { ascending: false }).range(a, b);
    if (action.trim()) x = x.ilike('action', `%${safeTerm(action)}%`); if (gym) x = x.eq('gym_id', gym); if (from) x = x.gte('created_at', from); if (to) x = x.lte('created_at', to + 'T23:59:59'); return x; };
  const p = usePaged(build, [action, gym, from, to], 25);
  const exp = async () => { const r = await build(0, 4999); downloadCsv('audit-log', (r.data || []).map((a) => ({ when: a.created_at, action: a.action, gym: a.gyms?.name || 'Platform', entity: a.entity, details: JSON.stringify(a.details) })), [{ label: 'When', key: 'when' }, { label: 'Action', key: 'action' }, { label: 'Gym', key: 'gym' }, { label: 'Entity', key: 'entity' }, { label: 'Details', key: 'details' }], { platform: true }); };
  return (
    <Area area="audit"><Page eyebrow="ZENTRO HQ" title="Audit logs" actions={<button className="btn sm" onClick={exp}>Export CSV</button>}>
      <Panel>
        <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <input placeholder="Action contains… (e.g. plan, refund)" value={action} onChange={(e) => setAction(e.target.value)} style={{ minWidth: 220 }} />
          <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <label className="row" style={{ alignItems: 'center', gap: 6 }}>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="row" style={{ alignItems: 'center', gap: 6 }}>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {p.error ? <div className="box">{p.error}</div> : <Table rows={p.rows} empty={p.loading ? 'Loading…' : 'No entries.'} cols={[{ label: 'When', render: (a) => fmtDT(a.created_at) }, { label: 'Action', render: (a) => String(a.action).replace(/_/g, ' ') }, { label: 'Gym', render: (a) => (a.gym_id ? <GymLink id={a.gym_id} name={a.gyms?.name} /> : 'Platform') }, { label: 'Entity', key: 'entity' },
          { label: '', render: (a) => <button className="btn sm" onClick={() => setOpen(a)}>Details</button> }]} />}
        <Pager p={p} />
        <p className="mut"><small>Entries cover gym registration, subscription and plan changes, feature and limit overrides, payment adjustments, account changes and platform settings.</small></p>
      </Panel>
      <Modal open={!!open} onClose={() => setOpen(null)} title="Audit entry">{open && <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify({ action: open.action, entity: open.entity, entity_id: open.entity_id, actor_id: open.actor_id, at: open.created_at, details: open.details }, null, 2)}</pre>}</Modal>
    </Page></Area>
  );
}
