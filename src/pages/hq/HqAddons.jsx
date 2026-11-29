import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Async, Badge, Kpi, Modal, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { fmtD } from '../../lib/util';
import { money } from '../../lib/entitlements';
import { Area, Confirm, slugKey, useCanWrite, useRpc } from './hq.jsx';

export default function HqAddons() {
  const st = useAsync(async () => {
    const [addons, plans, feats, res, ap, af, al, ga, inv] = await Promise.all([q(supabase.from('addons').select('*').order('name')), q(supabase.from('plans').select('id,name').neq('status', 'archived').order('display_order')),
      q(supabase.from('features').select('id,key,name').eq('is_core', false).order('sort')), q(supabase.from('limit_resources').select('*').order('sort')), q(supabase.from('addon_plans').select('*')),
      q(supabase.from('addon_features').select('*')), q(supabase.from('addon_limit_grants').select('*')), q(supabase.from('gym_addons').select('*, gyms(name)')),
      q(supabase.from('saas_invoices').select('total,status').eq('kind', 'addon'))]);
    return { addons, plans, feats, res, ap, af, al, ga, collected: inv.filter((i) => i.status === 'paid').reduce((s, i) => s + Number(i.total), 0) };
  }, []);
  const canWrite = useCanWrite('plans'); const [call, busy] = useRpc(); const [m, setM] = useState(null); const [subs, setSubs] = useState(null); const [arch, setArch] = useState(null);
  const open = (a, d) => setM(a ? { ...a, plans: new Set(d.ap.filter((x) => x.addon_id === a.id).map((x) => x.plan_id)), features: new Set(d.af.filter((x) => x.addon_id === a.id).map((x) => d.feats.find((f) => f.id === x.feature_id)?.key)),
    limits: Object.fromEntries(d.al.filter((x) => x.addon_id === a.id).map((x) => [x.resource_key, x.extra_value])) } : { isNew: true, name: '', key: '', description: '', monthly_price: 0, annual_price: 0, status: 'active', plans: new Set(), features: new Set(), limits: {} });
  const tog = (set, v) => { const s = new Set(set); s.has(v) ? s.delete(v) : s.add(v); return s; };
  return (
    <Area area="plans"><Page eyebrow="ZENTRO HQ" title="Add-ons" actions={canWrite && <button className="btn p sm" disabled={!st.data} onClick={() => open(null, st.data)}>Create add-on</button>}>
      <Async state={st}>{(d) => { const act = d.ga.filter((g) => g.status === 'active' && (!g.expires_at || new Date(g.expires_at) > new Date()));
        const mrr = act.reduce((s, g) => s + Number(g.price) / (g.billing_cycle === 'annual' ? 12 : 1), 0);
        return (<>
          <div className="kpis"><Kpi label="Active add-on subscriptions" value={act.length} /><Kpi label="Recurring add-on revenue (per month)" value={money(mrr)} sub="active add-ons, annual spread over 12" /><Kpi label="Collected from add-on invoices" value={money(d.collected)} sub="paid invoices of type add-on, all time" /></div>
          <Panel><Table rows={d.addons} empty="No add-ons yet." cols={[
            { label: 'Add-on', render: (a) => <><b>{a.name}</b><div className="mut"><small>{a.description}</small></div></> },
            { label: 'Price', render: (a) => `${money(a.monthly_price)} / mo · ${money(a.annual_price)} / yr` },
            { label: 'Eligible plans', render: (a) => d.plans.filter((p) => d.ap.some((x) => x.addon_id === a.id && x.plan_id === p.id)).map((p) => p.name).join(', ') || <span className="mut">None</span> },
            { label: 'Grants', render: (a) => <small>{[...d.af.filter((x) => x.addon_id === a.id).map((x) => d.feats.find((f) => f.id === x.feature_id)?.name), ...d.al.filter((x) => x.addon_id === a.id).map((x) => `+${x.extra_value} ${d.res.find((r) => r.key === x.resource_key)?.name}`)].filter(Boolean).join(', ') || '—'}</small> },
            { label: 'Gyms', render: (a) => d.ga.filter((g) => g.addon_id === a.id && g.status === 'active').length }, { label: 'Status', render: (a) => <Badge tone={a.status === 'active' ? 'ok' : ''}>{a.status}</Badge> },
            { label: '', render: (a) => <span className="row" style={{ flexWrap: 'wrap' }}><button className="btn sm" onClick={() => setSubs(a)}>Subscribed gyms</button>{canWrite && <button className="btn sm" onClick={() => open(a, d)}>Edit</button>}
              {canWrite && (a.status === 'archived' ? null : <button className="btn sm danger" onClick={() => setArch(a)}>{a.status === 'active' ? 'Disable' : 'Archive'}</button>)}</span> }]} /></Panel>
          <Modal wide open={!!m} onClose={() => setM(null)} title={m?.isNew ? 'Create add-on' : `Edit ${m?.name}`}>
            {m && (<><div className="fgrid">
              <label>Name<input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value, key: m.isNew ? slugKey(e.target.value) : m.key })} /></label>
              <label>Identifier<input value={m.key} disabled={!m.isNew} onChange={(e) => setM({ ...m, key: slugKey(e.target.value) })} /></label>
              <label className="wide">Description<input value={m.description || ''} onChange={(e) => setM({ ...m, description: e.target.value })} /></label>
              <label>Monthly price<input type="number" min="0" step="0.01" value={m.monthly_price} onChange={(e) => setM({ ...m, monthly_price: e.target.value })} /></label>
              <label>Annual price<input type="number" min="0" step="0.01" value={m.annual_price} onChange={(e) => setM({ ...m, annual_price: e.target.value })} /></label>
              <label>Status<select value={m.status} onChange={(e) => setM({ ...m, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option></select></label></div>
              <h4 style={{ margin: '12px 0 6px' }}>Eligible plans</h4><div className="row" style={{ flexWrap: 'wrap' }}>{d.plans.map((p) => <label key={p.id} className="row" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={m.plans.has(p.id)} onChange={() => setM({ ...m, plans: tog(m.plans, p.id) })} />{p.name}</label>)}</div>
              <h4 style={{ margin: '12px 0 6px' }}>Features it unlocks</h4><div className="fgrid">{d.feats.map((f) => <label key={f.key} className="row" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={m.features.has(f.key)} onChange={() => setM({ ...m, features: tog(m.features, f.key) })} />{f.name}</label>)}</div>
              <h4 style={{ margin: '12px 0 6px' }}>Extra capacity it grants</h4><div className="fgrid">{d.res.map((r) => <label key={r.key}>{r.name} (+{r.unit === 'MB' ? 'MB' : 'count'})<input type="number" min="0" value={m.limits[r.key] ?? ''} onChange={(e) => setM({ ...m, limits: { ...m.limits, [r.key]: e.target.value } })} /></label>)}</div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
                <button className="btn p" disabled={busy || !m.name.trim() || m.key.length < 3} onClick={() => call('hq_save_addon', { p: { id: m.isNew ? null : m.id, key: m.key, name: m.name, description: m.description, monthly_price: m.monthly_price, annual_price: m.annual_price, status: m.status, plans: [...m.plans], features: [...m.features], limits: m.limits } }, 'Add-on saved', () => { setM(null); st.reload(); })}>Save add-on</button></div></>)}
          </Modal>
          <Modal open={!!subs} onClose={() => setSubs(null)} title={subs ? `Gyms with ${subs.name}` : ''}>
            <Table rows={d.ga.filter((g) => g.addon_id === subs?.id)} empty="No gyms have this add-on." cols={[{ label: 'Gym', render: (g) => <Link to={`/hq/gyms/${g.gym_id}`}>{g.gyms?.name}</Link> }, { label: 'Status', key: 'status' }, { label: 'Price', render: (g) => `${money(g.price)} / ${g.billing_cycle === 'annual' ? 'yr' : 'mo'}` }, { label: 'Expires', render: (g) => (g.expires_at ? fmtD(g.expires_at) : 'No expiry') }]} />
            <p className="mut"><small>Add an add-on to a gym from that gym&apos;s page.</small></p></Modal>
          <Confirm open={!!arch} onClose={() => setArch(null)} danger title={`${arch?.status === 'active' ? 'Disable' : 'Archive'} ${arch?.name}?`} confirmLabel="Confirm" busy={busy}
            onConfirm={() => call('hq_save_addon', { p: { id: arch.id, name: arch.name, status: arch.status === 'active' ? 'inactive' : 'archived' } }, 'Add-on updated', () => { setArch(null); st.reload(); })}>
            <p className="mut">The add-on can no longer be sold. Gyms that already have it keep it until it is cancelled or expires.</p></Confirm></>); }}</Async>
    </Page></Area>
  );
}
