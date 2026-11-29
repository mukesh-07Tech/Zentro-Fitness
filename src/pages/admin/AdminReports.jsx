import { useEffect, useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Page, Panel, RangePicker, Table, Tabs, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import ClientReports from '../../components/ClientReports.jsx';
import { downloadCsv, downloadPdf } from '../../lib/exports';
import { fmtD, fmtDT, inr } from '../../lib/util';
import { useTenant } from '../../contexts/TenantContext.jsx';
import { Feature } from '../../components/Gate.jsx';

const REPORTS = {
  attendance: ['Attendance', async ({ from, to }) => ({ rows: await q(supabase.from('attendance_records').select('gym_date,check_in_at,check_out_at,client:profiles!attendance_records_client_id_fkey(full_name),trainer:profiles!attendance_records_trainer_id_fkey(full_name)').gte('gym_date', from).lte('gym_date', to).order('gym_date')),
    cols: [{ label: 'Date', key: 'gym_date' }, { label: 'Client', value: (r) => r.client?.full_name }, { label: 'Trainer', value: (r) => r.trainer?.full_name }, { label: 'Check-in', value: (r) => fmtDT(r.check_in_at) }, { label: 'Check-out', value: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : 'MISSING') }] })],
  membership: ['Memberships', async ({ from, to }) => ({ rows: await q(supabase.from('client_memberships').select('starts_on,ends_on,status,client:profiles!client_memberships_client_id_fkey(full_name),plan:membership_plans(name,price_inr)').lte('starts_on', to).gte('ends_on', from).order('ends_on')),
    cols: [{ label: 'Client', value: (r) => r.client?.full_name }, { label: 'Plan', value: (r) => r.plan?.name }, { label: 'Starts', key: 'starts_on' }, { label: 'Ends', key: 'ends_on' }, { label: 'Status', key: 'status' }, { label: 'List price', value: (r) => inr(r.plan?.price_inr) }] })],
  trainers: ['Trainer performance (30 days)', async () => ({ rows: await q(supabase.rpc('admin_trainer_performance')), cols: [{ label: 'Trainer', key: 'name' }, { label: 'Clients', key: 'clients' }, { label: 'Sessions completed', key: 'sessions_completed' }, { label: 'Client check-ins', key: 'checkins_30d' }, { label: 'Workout plans assigned', key: 'workouts_assigned_30d' }] })],
  progress: ['Client progress (weight)', async ({ from, to }) => {
    const w = await q(supabase.from('weight_logs').select('client_id,logged_on,weight_kg,client:profiles!weight_logs_client_id_fkey(full_name)').gte('logged_on', from).lte('logged_on', to).order('logged_on'));
    const m = new Map(); w.forEach((r) => { const e = m.get(r.client_id) || { name: r.client?.full_name, first: r.weight_kg, entries: 0 }; e.last = r.weight_kg; e.entries += 1; m.set(r.client_id, e); });
    return { rows: [...m.values()].map((e) => ({ ...e, change: (e.last - e.first).toFixed(1) })), cols: [{ label: 'Client', key: 'name' }, { label: 'First kg', key: 'first' }, { label: 'Latest kg', key: 'last' }, { label: 'Change kg', key: 'change' }, { label: 'Entries', key: 'entries' }] };
  }],
  workouts: ['Workout completion', async ({ from, to }) => {
    const c = await q(supabase.from('workout_completions').select('client_id,completed,client:profiles!workout_completions_client_id_fkey(full_name)').gte('completed_on', from).lte('completed_on', to));
    const m = new Map(); c.forEach((r) => { const e = m.get(r.client_id) || { name: r.client?.full_name, done: 0, logged: 0 }; e.logged += 1; if (r.completed) e.done += 1; m.set(r.client_id, e); });
    return { rows: [...m.values()], cols: [{ label: 'Client', key: 'name' }, { label: 'Exercises completed', key: 'done' }, { label: 'Entries logged', key: 'logged' }] };
  }],
  nutrition: ['Nutrition adherence (meals completed)', async ({ from, to }) => {
    const c = await q(supabase.from('meal_logs').select('client_id,completed,client:profiles!meal_logs_client_id_fkey(full_name)').gte('logged_on', from).lte('logged_on', to));
    const m = new Map(); c.forEach((r) => { const e = m.get(r.client_id) || { name: r.client?.full_name, done: 0, logged: 0 }; e.logged += 1; if (r.completed) e.done += 1; m.set(r.client_id, e); });
    return { rows: [...m.values()].map((e) => ({ ...e, pct: e.logged ? Math.round((e.done / e.logged) * 100) + '%' : '—' })), cols: [{ label: 'Client', key: 'name' }, { label: 'Meals completed', key: 'done' }, { label: 'Meals logged', key: 'logged' }, { label: 'Completion', key: 'pct' }] };
  }],
};

export default function AdminReports() {
  const toast = useToast(); const tenant = useTenant(); const [tab, setTab] = useState('attendance');
  // Which report each plan sees is data-driven: basic reports, advanced reports, and the per-client daily record are separate features.
  const TAB_FEATURE = { attendance: 'reports.basic', membership: 'reports.basic', trainers: 'reports.advanced', progress: 'reports.advanced', workouts: 'workouts.progress_reports', nutrition: 'reports.advanced', client: 'reports.daily' };
  const tabs = [...Object.entries(REPORTS).map(([k, v]) => [k, v[0]]), ['client', 'Daily / client record']].filter(([k]) => tenant.has(TAB_FEATURE[k]));
  useEffect(() => { if (tabs.length && !tabs.some(([k]) => k === tab)) setTab(tabs[0][0]); }, [tabs.map((x) => x[0]).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const [range, setRange] = useState(defaultRange(30)); const [client, setClient] = useState('');
  const st = useAsync(() => (tab === 'client' ? Promise.resolve(null) : REPORTS[tab][1](range)), [tab, range.from, range.to]);
  const clients = useAsync(() => q(supabase.from('profiles').select('id,full_name').eq('requested_role', 'client').eq('approval_status', 'approved').order('full_name')), []);
  const title = REPORTS[tab]?.[0];
  return (
    <Page eyebrow="Admin" title="Reports" actions={tab !== 'client' && <RangePicker value={range} onChange={setRange} />}>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'client' ? (<Async state={clients}>{(c) => (<><label style={{ maxWidth: 320 }}>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="">Choose a client…</option>{c.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>{client && <ClientReports key={client} clientId={client} name={c.find((x) => x.id === client)?.full_name} />}</>)}</Async>)
        : (<Panel title={title} right={st.data && <div className="row"><Feature f="reports.csv_export"><button className="btn sm" onClick={() => downloadCsv(`${tab}-${range.from}-${range.to}`, st.data.rows, st.data.cols)}>CSV</button></Feature><Feature f="reports.pdf_export"><button className="btn sm" onClick={() => downloadPdf(`${tab}-${range.from}-${range.to}`, title, `${fmtD(range.from)} to ${fmtD(range.to)}`, [{ title, rows: st.data.rows, cols: st.data.cols }]).catch((e) => toast(niceError(e)))}>PDF</button></Feature></div>}>
          <Async state={st}>{(d) => d && <Table rows={d.rows} rowKey="__none" cols={d.cols.map((c) => ({ label: c.label, render: (r) => (typeof c.value === 'function' ? c.value(r) : r[c.key]) ?? '—' }))} empty="No data for this period." />}</Async></Panel>)}
    </Page>
  );
}
