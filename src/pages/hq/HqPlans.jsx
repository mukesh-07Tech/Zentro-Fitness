import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import PlanComparison from '../../components/PlanComparison.jsx';
import { StatusBadge } from '../../components/Gate.jsx';
import { fmtD } from '../../lib/util';
import { limitLabel, money } from '../../lib/entitlements';
import { Area, Confirm, slugKey, useCanWrite, useRpc } from './hq.jsx';

const EMPTY = { name: '', key: '', description: '', category: 'standard', display_order: 0, is_recommended: false, is_public: true, status: 'active', currency: 'INR', monthly_price: 0, annual_price: 0,
  billing_cycles: ['monthly', 'annual'], custom_billing_months: '', trial_days: 0, setup_fee: 0, discount_pct: 0, promo_monthly_price: '', promo_annual_price: '', promo_starts_on: '', promo_ends_on: '',
  tax_rate_pct: '', renewal_rule: 'auto', support_level: 'standard' };

async function loadAll() {
  const [plans, subs, pf, pl, feats, cats, res, ap, addons] = await Promise.all([
    q(supabase.from('plans').select('*').order('display_order')), q(supabase.from('subscriptions').select('plan_id,status,gym_id')),
    q(supabase.from('plan_features').select('plan_id,feature_id,enabled')), q(supabase.from('plan_limits').select('*')),
    q(supabase.from('features').select('id,key,name,is_core,is_globally_enabled,category_id,sort').order('sort')), q(supabase.from('feature_categories').select('*').order('sort')),
    q(supabase.from('limit_resources').select('*').order('sort')), q(supabase.from('addon_plans').select('plan_id,addons(name,monthly_price,status)')), q(supabase.from('addons').select('id')),
  ]);
  return { plans, subs, pf, pl, feats, cats, res, ap, addons };
}

export default function HqPlans() {
  const st = useAsync(loadAll, []);
  const [tab, setTab] = useState('plans'); const [filter, setFilter] = useState('all'); const [search, setSearch] = useState(''); const [sort, setSort] = useState('order');
  const [edit, setEdit] = useState(null); const [view, setView] = useState(null); const [dup, setDup] = useState(null); const [statusT, setStatusT] = useState(null); const [gymsOf, setGymsOf] = useState(null);
  const [cycle, setCycle] = useState('monthly');
  const canWrite = useCanWrite('plans'); const [call, busy] = useRpc();

  const model = useMemo(() => {
    if (!st.data) return null;
    const { plans, subs, pf, pl, feats, cats, res, ap } = st.data;
    const catName = new Map(cats.map((c) => [c.id, c.name])); const featById = new Map(feats.map((f) => [f.id, f]));
    return {
      cats, res, feats: feats.map((f) => ({ ...f, category: catName.get(f.category_id) })),
      plans: plans.map((p) => {
        const keys = pf.filter((x) => x.plan_id === p.id && x.enabled).map((x) => featById.get(x.feature_id)?.key).filter(Boolean);
        const mine = subs.filter((s) => s.plan_id === p.id);
        return { ...p, features: keys, feature_count: keys.length, limits: Object.fromEntries(pl.filter((l) => l.plan_id === p.id).map((l) => [l.resource_key, { limit: l.limit_value, unlimited: l.is_unlimited }])),
          gyms: mine.length, active_gyms: mine.filter((s) => ['active', 'trial', 'past_due', 'grace_period', 'payment_failed'].includes(s.status)).length,
          addons: ap.filter((a) => a.plan_id === p.id && a.addons?.status === 'active').map((a) => ({ name: a.addons.name, monthly_price: a.addons.monthly_price })), is_recommended: p.is_recommended };
      }),
    };
  }, [st.data]);

  const shown = useMemo(() => {
    if (!model) return [];
    let l = model.plans.filter((p) => (filter === 'all' || p.status === filter) && (!search.trim() || (p.name + p.key + (p.description || '')).toLowerCase().includes(search.trim().toLowerCase())));
    const by = { order: (a, b) => a.display_order - b.display_order, name: (a, b) => a.name.localeCompare(b.name), price: (a, b) => a.monthly_price - b.monthly_price, gyms: (a, b) => b.gyms - a.gyms, updated: (a, b) => new Date(b.updated_at) - new Date(a.updated_at) };
    return l.sort(by[sort]);
  }, [model, filter, search, sort]);

  const openNew = () => setEdit({ form: { ...EMPTY, display_order: ((model?.plans.length || 0) + 1) * 10 }, features: new Set(), limits: Object.fromEntries(model.res.map((r) => [r.key, { unlimited: false, limit: 0 }])), isNew: true });
  const openEdit = (p) => setEdit({ form: { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, p[k] ?? EMPTY[k]])), id: p.id, key: p.key }, features: new Set(p.features),
    limits: Object.fromEntries(model.res.map((r) => [r.key, { unlimited: !!p.limits[r.key]?.unlimited, limit: p.limits[r.key]?.limit ?? 0 }])), isNew: false });

  return (
    <Area area="plans"><Page eyebrow="ZENTRO HQ" title="Plans and pricing" actions={canWrite && <button className="btn p sm" disabled={!model} onClick={openNew}>Create plan</button>}>
      <Tabs tabs={[['plans', 'Plans'], ['compare', 'Compare plans']]} value={tab} onChange={setTab} />
      <Async state={st}>{() => model && (tab === 'compare' ? (<>
        <Panel title="Side-by-side comparison" right={<Tabs tabs={[['monthly', 'Monthly'], ['annual', 'Annual']]} value={cycle} onChange={setCycle} />}>
          <PlanComparison plans={model.plans.filter((p) => p.status !== 'archived')} features={model.feats.filter((f) => !f.is_core)} resources={model.res} cycle={cycle} />
          <p className="mut"><small>This internal view shows every feature. Which features appear on the public pricing page is set per feature in <Link to="/hq/features">Features</Link>. Internal features and settings are never exposed publicly.</small></p>
        </Panel></>) : (<>
        <div className="row" style={{ margin: '12px 0', flexWrap: 'wrap' }}>
          <Tabs tabs={[['all', 'All plans'], ['active', 'Active'], ['inactive', 'Inactive'], ['archived', 'Archived']]} value={filter} onChange={setFilter} />
          <input placeholder="Search plans" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort"><option value="order">Display order</option><option value="name">Name</option><option value="price">Monthly price</option><option value="gyms">Most gyms</option><option value="updated">Recently updated</option></select>
        </div>
        {!shown.length ? <div className="mut empty">No plans match.</div> : (
          <div className="plangrid">{shown.map((p) => (
            <div key={p.id} className="card panel plancard">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div><h3>{p.name}</h3><div className="mut"><small>{p.key}</small></div></div>
                <span className="row" style={{ gap: 4 }}>{p.is_recommended && <Badge tone="ok">Recommended</Badge>}<Badge tone={p.status === 'active' ? 'ok' : p.status === 'inactive' ? 'warn' : ''}>{p.status}</Badge></span>
              </div>
              <p className="mut" style={{ minHeight: 40 }}>{p.description || 'No description.'}</p>
              <div className="plan-price"><b>{money(p.monthly_price, p.currency)}</b><small> / month</small><div className="mut"><small>{money(p.annual_price, p.currency)} / year · billing: {p.billing_cycles.join(', ')}</small></div></div>
              <dl className="plan-facts">
                <div><dt>Trial</dt><dd>{p.trial_days > 0 ? `${p.trial_days} days` : 'None'}</dd></div>
                <div><dt>Max clients</dt><dd>{limitLabel(p.limits.clients)}</dd></div>
                <div><dt>Max trainers</dt><dd>{limitLabel(p.limits.trainers)}</dd></div>
                <div><dt>Storage</dt><dd>{limitLabel(p.limits.storage_mb, 'MB')}</dd></div>
                <div><dt>Enabled features</dt><dd>{p.feature_count}</dd></div>
                <div><dt>Gyms (active)</dt><dd>{p.gyms} ({p.active_gyms})</dd></div>
                <div><dt>Visibility</dt><dd>{p.is_public ? 'Public' : 'Hidden'}</dd></div>
                <div><dt>Created</dt><dd>{fmtD(p.created_at)}</dd></div>
                <div><dt>Updated</dt><dd>{fmtD(p.updated_at)}</dd></div>
              </dl>
              <div className="row" style={{ flexWrap: 'wrap', marginTop: 12 }}>
                <button className="btn sm" onClick={() => setView(p)}>View</button>
                {canWrite && <button className="btn sm" onClick={() => openEdit(p)}>Edit</button>}
                {canWrite && <button className="btn sm" onClick={() => setDup({ p, name: `${p.name} copy`, key: slugKey(`${p.key}-copy`) })}>Duplicate</button>}
                <button className="btn sm" onClick={() => setGymsOf(p)}>Subscribed gyms</button>
                {canWrite && p.status !== 'archived' && <button className="btn sm" onClick={() => setStatusT({ p, to: p.status === 'active' ? 'inactive' : 'active' })}>{p.status === 'active' ? 'Deactivate' : 'Activate'}</button>}
                {canWrite && (p.status === 'archived' ? <button className="btn sm" onClick={() => setStatusT({ p, to: 'inactive' })}>Restore</button> : <button className="btn sm danger" onClick={() => setStatusT({ p, to: 'archived' })}>Archive</button>)}
              </div>
            </div>))}</div>)}
      </>))}</Async>

      {edit && model && <PlanEditor model={model} edit={edit} setEdit={setEdit} busy={busy} onClose={() => setEdit(null)}
        onSave={() => {
          const f = edit.form;
          call('hq_save_plan', { p: { ...f, id: edit.isNew ? null : f.id, features: [...edit.features], limits: edit.limits } }, edit.isNew ? 'Plan created' : 'Plan saved', () => { setEdit(null); st.reload(); });
        }} />}

      <Modal wide open={!!view} onClose={() => setView(null)} title={view ? `${view.name} plan` : ''}>
        {view && model && (<>
          <p className="mut">{view.description}</p>
          <div className="fgrid">{[['Monthly', money(view.monthly_price, view.currency)], ['Annual', money(view.annual_price, view.currency)], ['Setup fee', money(view.setup_fee, view.currency)], ['Discount', `${view.discount_pct}%`],
            ['Promo', view.promo_monthly_price != null || view.promo_annual_price != null ? `${view.promo_monthly_price ?? '—'} / ${view.promo_annual_price ?? '—'} until ${view.promo_ends_on || 'further notice'}` : 'None'],
            ['Tax', view.tax_rate_pct == null ? 'Platform default' : `${view.tax_rate_pct}%`], ['Renewal', view.renewal_rule], ['Support', view.support_level]].map(([k, v]) => <div key={k}><small className="mut">{k}</small><div>{v}</div></div>)}</div>
          <h4 style={{ margin: '14px 0 6px' }}>Limits</h4>
          <div className="fgrid">{model.res.map((r) => <div key={r.key}><small className="mut">{r.name}</small><div>{limitLabel(view.limits[r.key], r.unit)}</div></div>)}</div>
          <h4 style={{ margin: '14px 0 6px' }}>Features ({view.feature_count} enabled, plus core features every gym keeps)</h4>
          {model.cats.map((c) => { const fl = model.feats.filter((f) => f.category_id === c.id && !f.is_core); return fl.length ? <p key={c.id}><b>{c.name}:</b> {fl.map((f) => <span key={f.key} className={view.features.includes(f.key) ? '' : 'mut'} style={view.features.includes(f.key) ? undefined : { textDecoration: 'line-through' }}>{f.name}; </span>)}</p> : null; })}
        </>)}
      </Modal>
      <Confirm open={!!dup} onClose={() => setDup(null)} title="Duplicate plan" confirmLabel="Create copy" busy={busy} disabled={!dup?.name?.trim() || !dup?.key}
        onConfirm={() => call('hq_duplicate_plan', { p_plan: dup.p.id, p_name: dup.name, p_key: dup.key }, 'Plan duplicated (inactive and hidden until you activate it)', () => { setDup(null); st.reload(); })}>
        {dup && <div className="fgrid"><label>New name<input value={dup.name} onChange={(e) => setDup({ ...dup, name: e.target.value, key: slugKey(e.target.value) })} /></label><label>Identifier<input value={dup.key} onChange={(e) => setDup({ ...dup, key: slugKey(e.target.value) })} /></label></div>}
      </Confirm>
      <Confirm open={!!statusT} onClose={() => setStatusT(null)} danger={statusT?.to === 'archived'} busy={busy} title={statusT ? `${{ active: 'Activate', inactive: statusT.p.status === 'archived' ? 'Restore' : 'Deactivate', archived: 'Archive' }[statusT.to]} ${statusT.p.name}?` : ''}
        confirmLabel="Confirm" onConfirm={() => call('hq_set_plan_status', { p_plan: statusT.p.id, p_status: statusT.to }, 'Plan updated', () => { setStatusT(null); st.reload(); })}>
        <p className="mut">{statusT?.to === 'active' ? 'The plan can be assigned to gyms and shown publicly (if public).' : 'Gyms already on this plan keep it and keep their features. The plan just cannot be newly assigned or shown on the public pricing page.'}</p>
      </Confirm>
      <GymsOfPlan plan={gymsOf} onClose={() => setGymsOf(null)} />
    </Page></Area>
  );
}

function GymsOfPlan({ plan, onClose }) {
  const st = useAsync(() => (plan ? q(supabase.from('subscriptions').select('status,billing_cycle,current_period_end,gym_id,gyms(name)').eq('plan_id', plan.id)) : []), [plan?.id]);
  return (
    <Modal open={!!plan} onClose={onClose} title={plan ? `Gyms on ${plan.name}` : ''}>
      <Table rowKey="gym_id" rows={st.data || []} empty={st.loading ? 'Loading…' : 'No gyms are on this plan.'} cols={[
        { label: 'Gym', render: (r) => <Link to={`/hq/gyms/${r.gym_id}`}>{r.gyms?.name}</Link> }, { label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { label: 'Billing', key: 'billing_cycle' }, { label: 'Renews', render: (r) => fmtD(r.current_period_end) }]} />
    </Modal>
  );
}

function PlanEditor({ model, edit, setEdit, onClose, onSave, busy }) {
  const toast = useToast();
  const [tab, setTab] = useState('basic'); const [fs, setFs] = useState('');
  const f = edit.form;
  const set = (k) => (e) => setEdit({ ...edit, form: { ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value } });
  const setLimit = (k, v) => setEdit({ ...edit, limits: { ...edit.limits, [k]: { ...edit.limits[k], ...v } } });
  const toggleF = (key) => { const s = new Set(edit.features); s.has(key) ? s.delete(key) : s.add(key); setEdit({ ...edit, features: s }); };
  const toggleCycle = (c) => { const s = new Set(f.billing_cycles); s.has(c) ? s.delete(c) : s.add(c); setEdit({ ...edit, form: { ...f, billing_cycles: [...s] } }); };
  const validate = () => {
    if (f.name.trim().length < 2) return 'Enter a plan name.';
    if (edit.isNew && !/^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/.test(f.key)) return 'The identifier needs 3 to 40 lowercase letters, numbers, dashes or underscores.';
    for (const k of ['monthly_price', 'annual_price', 'setup_fee']) if (f[k] === '' || Number(f[k]) < 0) return 'Prices and fees must be zero or more.';
    if (Number(f.discount_pct) < 0 || Number(f.discount_pct) > 100) return 'Discount must be between 0 and 100.';
    if (!f.billing_cycles.length) return 'Offer at least one billing cycle.';
    if (f.promo_starts_on && f.promo_ends_on && f.promo_ends_on < f.promo_starts_on) return 'The promotion must end after it starts.';
    for (const r of model.res) { const l = edit.limits[r.key]; if (!l.unlimited && (l.limit === '' || Number(l.limit) < 0 || !Number.isInteger(Number(l.limit)))) return `Set a whole-number limit for ${r.name}, or choose Unlimited.`; }
    return null;
  };
  const save = () => { const e = validate(); if (e) { toast(e); return; } onSave(); };
  return (
    <Modal wide open onClose={onClose} title={edit.isNew ? 'Create plan' : `Edit ${f.name}`}>
      <Tabs tabs={[['basic', 'Basic'], ['pricing', 'Pricing'], ['limits', 'Usage limits'], ['features', `Features (${edit.features.size})`]]} value={tab} onChange={setTab} />
      {tab === 'basic' && (<div className="fgrid" style={{ marginTop: 12 }}>
        <label>Plan name<input value={f.name} onChange={(e) => setEdit({ ...edit, form: { ...f, name: e.target.value, key: edit.isNew ? slugKey(e.target.value) : f.key } })} /></label>
        <label>Unique identifier<input value={f.key} disabled={!edit.isNew} onChange={(e) => setEdit({ ...edit, form: { ...f, key: slugKey(e.target.value) } })} /><small className="mut">{edit.isNew ? 'Cannot be changed later.' : 'Fixed once created.'}</small></label>
        <label className="wide">Short description<textarea rows="2" value={f.description || ''} onChange={set('description')} /></label>
        <label>Plan category<input value={f.category} onChange={set('category')} /></label>
        <label>Display order<input type="number" value={f.display_order} onChange={set('display_order')} /></label>
        <label>Support level<input value={f.support_level} onChange={set('support_level')} placeholder="Email, Priority, Dedicated manager…" /></label>
        <label>Status<select value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option></select></label>
        <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={f.is_recommended} onChange={set('is_recommended')} />Recommended plan (only one)</label>
        <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={f.is_public} onChange={set('is_public')} />Visible on the public pricing page</label>
      </div>)}
      {tab === 'pricing' && (<div className="fgrid" style={{ marginTop: 12 }}>
        <label>Currency<input value={f.currency} maxLength="3" onChange={(e) => setEdit({ ...edit, form: { ...f, currency: e.target.value.toUpperCase() } })} /></label>
        <label>Monthly price<input type="number" min="0" step="0.01" value={f.monthly_price} onChange={set('monthly_price')} /></label>
        <label>Annual price<input type="number" min="0" step="0.01" value={f.annual_price} onChange={set('annual_price')} /></label>
        <label>Setup fee (first invoice)<input type="number" min="0" step="0.01" value={f.setup_fee} onChange={set('setup_fee')} /></label>
        <label>Trial length (days, 0 = none)<input type="number" min="0" value={f.trial_days} onChange={set('trial_days')} /></label>
        <label>Standing discount (%)<input type="number" min="0" max="100" step="0.01" value={f.discount_pct} onChange={set('discount_pct')} /></label>
        <label>Promo monthly price<input type="number" min="0" step="0.01" value={f.promo_monthly_price ?? ''} onChange={set('promo_monthly_price')} /></label>
        <label>Promo annual price<input type="number" min="0" step="0.01" value={f.promo_annual_price ?? ''} onChange={set('promo_annual_price')} /></label>
        <label>Promo starts<input type="date" value={f.promo_starts_on || ''} onChange={set('promo_starts_on')} /></label>
        <label>Promo ends<input type="date" value={f.promo_ends_on || ''} onChange={set('promo_ends_on')} /></label>
        <label>Tax rate for this plan (%)<input type="number" min="0" max="100" step="0.01" value={f.tax_rate_pct ?? ''} onChange={set('tax_rate_pct')} placeholder="blank = platform default" /></label>
        <label>Renewal rule<select value={f.renewal_rule} onChange={set('renewal_rule')}><option value="auto">Automatic renewal invoices</option><option value="manual">Manual renewal</option></select></label>
        <div><small className="mut">Billing cycles offered</small><div className="row">{['monthly', 'annual'].map((c) => <label key={c} className="row" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={f.billing_cycles.includes(c)} onChange={() => toggleCycle(c)} />{c}</label>)}</div></div>
        <label>Custom billing length (months, optional)<input type="number" min="1" value={f.custom_billing_months ?? ''} onChange={set('custom_billing_months')} /></label>
        <p className="mut wide"><small>Price changes apply to future invoices only. Existing paid periods are never repriced. Proration and effective dates for plan changes are platform settings.</small></p>
      </div>)}
      {tab === 'limits' && (<div style={{ marginTop: 12 }}>
        {model.res.map((r) => { const l = edit.limits[r.key]; return (
          <div key={r.key} className="row" style={{ alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ flex: 1 }}><b>{r.name}</b><div className="mut"><small>{r.description}</small></div></div>
            <select value={l.unlimited ? 'unlimited' : 'fixed'} onChange={(e) => setLimit(r.key, { unlimited: e.target.value === 'unlimited' })} aria-label={`${r.name} mode`}><option value="fixed">Fixed limit</option><option value="unlimited">Unlimited</option></select>
            <input type="number" min="0" step="1" style={{ width: 130 }} disabled={l.unlimited} value={l.unlimited ? '' : l.limit} onChange={(e) => setLimit(r.key, { limit: e.target.value })} aria-label={`${r.name} limit`} /><span className="mut" style={{ width: 40 }}>{r.unit === 'MB' ? 'MB' : ''}</span>
          </div>); })}
        <p className="mut"><small>Unlimited is stored as an explicit setting, never as a big number. Usage warning thresholds (for example 75, 90 and 100 percent) are platform-wide in Settings. Gym-specific custom limits are set on the gym page.</small></p>
      </div>)}
      {tab === 'features' && (<div style={{ marginTop: 12 }}>
        <input placeholder="Filter features" value={fs} onChange={(e) => setFs(e.target.value)} style={{ marginBottom: 8 }} />
        {model.cats.map((c) => {
          const list = model.feats.filter((x) => x.category_id === c.id && (!fs || (x.name + x.key).toLowerCase().includes(fs.toLowerCase())));
          if (!list.length) return null;
          const sel = list.filter((x) => !x.is_core);
          return (<div key={c.id} style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><b>{c.name}</b>
              {sel.length > 0 && <span className="row"><button type="button" className="btn sm" onClick={() => { const s = new Set(edit.features); sel.forEach((x) => s.add(x.key)); setEdit({ ...edit, features: s }); }}>All</button><button type="button" className="btn sm" onClick={() => { const s = new Set(edit.features); sel.forEach((x) => s.delete(x.key)); setEdit({ ...edit, features: s }); }}>None</button></span>}</div>
            <div className="fgrid">{list.map((x) => (
              <label key={x.key} className="row" style={{ alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={x.is_core || edit.features.has(x.key)} disabled={x.is_core} onChange={() => toggleF(x.key)} />{x.name}
                {x.is_core && <small className="mut">always included</small>}{!x.is_globally_enabled && <small className="mut">switched off platform-wide</small>}</label>))}</div>
          </div>);
        })}
      </div>)}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
        <button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy} onClick={save}>{busy ? 'Saving…' : edit.isNew ? 'Create plan' : 'Save changes'}</button>
      </div>
    </Modal>
  );
}
