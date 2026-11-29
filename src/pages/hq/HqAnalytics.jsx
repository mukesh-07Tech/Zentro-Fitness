import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Async, Badge, Kpi, Page, Panel, Progress, Table, Tabs, useAsync } from '../../components/ui.jsx';
import { Chart } from '../../components/Charts.jsx';
import { downloadCsv } from '../../lib/exports';
import { fmtNum, fmtStorage, money } from '../../lib/entitlements';
import { daysAgoStr, todayStr } from '../../lib/util';
import { Area } from './hq.jsx';

export default function HqAnalytics() {
  const [tab, setTab] = useState('plans');
  return (
    <Area area="analytics"><Page eyebrow="ZENTRO HQ" title="Analytics and usage">
      <Tabs tabs={[['plans', 'Plan analytics'], ['usage', 'Gym usage monitoring'], ['adoption', 'Feature adoption']]} value={tab} onChange={setTab} />
      {tab === 'plans' ? <PlanAnalytics /> : tab === 'usage' ? <Usage /> : <Adoption />}
    </Page></Area>
  );
}

function PlanAnalytics() {
  const [from, setFrom] = useState(daysAgoStr(180)); const [to, setTo] = useState(todayStr()); const [plan, setPlan] = useState(''); const [gym, setGym] = useState('');
  const plans = useAsync(() => q(supabase.from('plans').select('id,name').order('display_order')), []);
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name').order('name')), []);
  const st = useAsync(() => q(supabase.rpc('hq_plan_analytics', { p_from: from, p_to: to, p_plan: plan || null, p_gym: gym || null })), [from, to, plan, gym]);
  const exp = (d) => downloadCsv(`plan-analytics-${from}-to-${to}`, d.per_plan, [{ label: 'Plan', key: 'name' }, { label: 'Gyms', key: 'gyms' }, { label: 'Active subscriptions', key: 'active_subscriptions' }, { label: 'MRR', key: 'mrr' }, { label: 'Revenue (monthly billing)', key: 'revenue_monthly_billing' }, { label: 'Revenue (annual billing)', key: 'revenue_annual_billing' }], { platform: true });
  return (<>
    <div className="row" style={{ margin: '12px 0', flexWrap: 'wrap' }}>
      <label className="row" style={{ alignItems: 'center', gap: 6 }}>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="row" style={{ alignItems: 'center', gap: 6 }}>To<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan"><option value="">All plans</option>{(plans.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
      {st.data && <button className="btn sm" onClick={() => exp(st.data)}>Export CSV</button>}
    </div>
    <Async state={st}>{(d) => (<>
      <div className="kpis"><Kpi label="Upgrades" value={d.events.upgrades} /><Kpi label="Downgrades" value={d.events.downgrades} /><Kpi label="Cancellations" value={d.events.cancellations} /><Kpi label="Trials started" value={d.events.trials_started} />
        <Kpi label="Trial conversions" value={d.events.trial_conversions} sub={d.events.trials_started ? `${Math.round((d.events.trial_conversions / d.events.trials_started) * 100)}% of trials started in period` : null} />
        <Kpi label="Add-on subscriptions" value={d.events.addon_subscriptions} sub={`${money(d.events.addon_revenue)} collected`} /></div>
      <div className="g2"><Panel title="Collected revenue by month"><Chart type="bar" data={d.revenue_series} x="month" keys={[{ k: 'revenue', name: 'Revenue' }]} /></Panel>
        <Panel title="New subscriptions and trials by month"><Chart type="bar" data={d.subscription_growth} x="month" keys={[{ k: 'new', name: 'New' }]} /></Panel></div>
      <Panel title="Per plan"><Table rows={d.per_plan} empty="No plans." cols={[{ label: 'Plan', key: 'name' }, { label: 'Gyms', key: 'gyms' }, { label: 'Active subscriptions', key: 'active_subscriptions' }, { label: 'MRR', render: (r) => money(r.mrr) },
        { label: 'Revenue in period, monthly billing', render: (r) => money(r.revenue_monthly_billing) }, { label: 'Revenue in period, annual billing', render: (r) => money(r.revenue_annual_billing) }]} />
        <p className="mut"><small>Revenue is verified payments net of refunds, attributed to the plan and billing cycle recorded on each invoice. Trial conversions count first payments by gyms that began on a trial.</small></p></Panel>
    </>)}</Async>
  </>);
}

function Usage() {
  const [level, setLevel] = useState('attention'); const [gym, setGym] = useState('');
  const st = useAsync(() => q(supabase.rpc('hq_usage_overview')), []);
  const rows = (st.data || []).filter((r) => (!gym || r.gym_id === gym) && (level === 'all' ? true : level === 'attention' ? r.level !== 'ok' : r.level === level));
  const gyms = [...new Map((st.data || []).map((r) => [r.gym_id, r.gym])).entries()];
  const fmt = (r, v) => (r.resource === 'storage_mb' ? fmtStorage(Number(v)) : fmtNum(v));
  const tone = { ok: 'ok', warning: 'warn', high: 'warn', limit: 'bad' }; const label = { ok: 'OK', warning: 'Warning', high: 'High usage', limit: 'Limit reached' };
  return (<>
    <div className="row" style={{ margin: '12px 0', flexWrap: 'wrap' }}>
      <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level"><option value="attention">Needs attention</option><option value="all">All usage</option><option value="warning">Warning</option><option value="high">High usage</option><option value="limit">Limit reached</option></select>
      <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{gyms.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
      <button className="btn sm" onClick={() => downloadCsv('gym-usage', rows.map((r) => ({ gym: r.gym, plan: r.plan, resource: r.resource_name, used: r.used, limit: r.unlimited ? 'Unlimited' : r.limit, percent: r.pct, level: label[r.level] })), [{ label: 'Gym', key: 'gym' }, { label: 'Plan', key: 'plan' }, { label: 'Resource', key: 'resource' }, { label: 'Used', key: 'used' }, { label: 'Limit', key: 'limit' }, { label: '% used', key: 'percent' }, { label: 'Level', key: 'level' }], { platform: true })}>Export CSV</button>
    </div>
    <Async state={st}>{() => (<Panel><Table rowKey="k" rows={rows.map((r) => ({ ...r, k: r.gym_id + r.resource }))} empty="Nothing needs attention." cols={[
      { label: 'Gym', render: (r) => <Link to={`/hq/gyms/${r.gym_id}`}>{r.gym}</Link> }, { label: 'Plan', render: (r) => r.plan || '—' }, { label: 'Resource', key: 'resource_name' },
      { label: 'Used', render: (r) => fmt(r, r.used) }, { label: 'Limit', render: (r) => (r.unlimited ? 'Unlimited' : fmt(r, r.limit)) },
      { label: 'Consumed', render: (r) => (r.unlimited ? '—' : <span style={{ display: 'block', minWidth: 110 }}><Progress value={Math.min(100, r.pct)} max={100} /><small className="mut">{r.pct}%</small></span>) },
      { label: 'Level', render: (r) => <Badge tone={tone[r.level]}>{label[r.level]}</Badge> }]} />
      <p className="mut"><small>Thresholds (default 75, 90 and 100 percent) are set in Settings. Reaching a limit blocks only new additions of that resource; nothing else is affected.</small></p></Panel>)}</Async>
  </>);
}

function Adoption() {
  const st = useAsync(() => q(supabase.rpc('hq_feature_adoption')), []);
  return (<Async state={st}>{(rows) => (<Panel title="Plan-wise feature adoption"><Table rowKey="k" rows={rows.map((r, i) => ({ ...r, k: i }))} empty="No data." cols={[{ label: 'Plan', key: 'plan' }, { label: 'Feature', key: 'feature' }, { label: 'Gyms with the feature', key: 'gyms_enabled' },
    { label: 'Gyms using it', render: (r) => (r.gyms_using == null ? <span className="mut">Not measured</span> : r.gyms_using) },
    { label: 'Adoption', render: (r) => (r.gyms_using == null || !r.gyms_enabled ? '—' : `${Math.round((r.gyms_using / r.gyms_enabled) * 100)}%`) }]} />
    <p className="mut"><small>&ldquo;Using&rdquo; means the gym has created at least one record for the feature. Features without their own data table (for example exports) are not measured.</small></p></Panel>)}</Async>);
}
