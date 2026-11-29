import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Kpi, Page, Panel, RangePicker, Table, Tabs, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import ProgressCharts from '../../components/ProgressCharts.jsx';
import ClientReports from '../../components/ClientReports.jsx';
import { fmtD, fmtDT } from '../../lib/util';
import { useTenant } from '../../contexts/TenantContext.jsx';

const TABS = [['overview', 'Overview'], ['progress', 'Progress'], ['workouts', 'Workouts'], ['nutrition', 'Nutrition'], ['attendance', 'Attendance'], ['notes', 'Notes'], ['reports', 'Reports']];

// A client's detail page only offers the tabs whose features this gym's plan includes (the data is also blocked by the database).
const TAB_FEATURE = { overview: null, progress: ['clients.progress_tracking', 'tracking.progress_charts', 'tracking.weight'], workouts: 'workouts.plans', nutrition: 'nutrition.plans',
  attendance: ['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout'], notes: 'clients.history', reports: 'reports.daily' };

function Overview({ d }) {
  return (
    <div className="g2">
      <Panel title="Profile"><p>{d.profile.full_name} · {d.profile.phone || 'no phone'}</p><p className="mut">Age {d.cp?.age ?? '—'} · Goal: {d.cp?.fitness_goal || 'not set'} · Level: {d.cp?.experience_level || 'not set'}</p>
        <p><b>Membership:</b> {d.membership ? `${d.membership.plan?.name} (${fmtD(d.membership.starts_on)} to ${fmtD(d.membership.ends_on)})` : 'None'}</p>
        <p><b>Health information:</b> {d.med ? (d.med.injury_info || 'None provided') : 'Not shared (client has not given consent)'}</p></Panel>
      <Panel title="Trainer history"><Table rows={d.asg} empty="No trainer assigned." cols={[{ label: 'Trainer', render: (a) => d.trainers[a.trainer_id] || 'Another trainer' }, { label: 'Status', render: (a) => <Badge tone={a.status === 'active' ? 'ok' : a.status === 'ended' ? '' : 'warn'}>{a.status.replace('_', ' ')}</Badge> }, { label: 'From', render: (a) => fmtD(a.started_at) }, { label: 'To', render: (a) => fmtD(a.ended_at) }]} /></Panel>
    </div>
  );
}
function Workouts({ id }) {
  const st = useAsync(async () => ({
    plans: await q(supabase.from('workout_plans').select('*').eq('client_id', id).order('created_at', { ascending: false })),
    comp: await q(supabase.from('workout_completions').select('*,pe:workout_plan_exercises(sets,reps,weight_kg,exercise:exercises(name),plan:workout_plans(name))').eq('client_id', id).order('completed_on', { ascending: false }).limit(100)),
  }), [id]);
  return (<Async state={st}>{(d) => (<div className="pg">
    <Panel title="Assigned plans"><Table rows={d.plans} empty="No workout plans yet." cols={[{ label: 'Plan', key: 'name' }, { label: 'Period', render: (p) => `${fmtD(p.start_date)} – ${p.end_date ? fmtD(p.end_date) : 'open'}` }, { label: 'Status', render: (p) => <Badge>{p.status}</Badge> }]} /></Panel>
    <Panel title="Completed by client (actual vs prescribed)"><Table rows={d.comp} empty="Nothing completed yet." cols={[{ label: 'Date', render: (c) => fmtD(c.completed_on) }, { label: 'Exercise', render: (c) => c.pe?.exercise?.name }, { label: 'Prescribed', render: (c) => `${c.pe?.sets ?? '-'}×${c.pe?.reps ?? '-'} @ ${c.pe?.weight_kg ?? '-'} kg` }, { label: 'Actual', render: (c) => `${c.sets_done ?? '-'}×${c.reps_done ?? '-'} @ ${c.weight_done_kg ?? '-'} kg` }, { label: 'Feedback', render: (c) => c.feedback || '—' }]} /></Panel></div>)}</Async>);
}
function Nutrition({ id }) {
  const st = useAsync(async () => {
    const plans = await q(supabase.from('meal_plans').select('*').eq('client_id', id).order('valid_from', { ascending: false }));
    if (!plans.length) return { plans: [], items: [], totals: [] };
    const [items, totals] = await Promise.all([q(supabase.from('meal_plan_item_nutrition').select('*').eq('meal_plan_id', plans[0].id)), q(supabase.from('meal_plan_totals').select('*').eq('meal_plan_id', plans[0].id))]);
    return { plans, items, totals };
  }, [id]);
  return (<Async state={st}>{(d) => !d.plans.length ? <div className="mut empty">No meal plan assigned.</div> : (<div className="pg">
    <Panel title={`Current plan: ${d.plans[0].name}`}>{(() => { const t = d.totals.find((x) => x.meal_type == null); return t && <div className="kpis"><Kpi label="Calories" value={t.kcal} /><Kpi label="Protein g" value={t.protein_g} /><Kpi label="Carbs g" value={t.carbs_g} /><Kpi label="Fat g" value={t.fat_g} /><Kpi label="Fibre g" value={t.fibre_g} /></div>; })()}
      <Table rows={d.items} cols={[{ label: 'Meal', key: 'meal_type' }, { label: 'Food', render: (i) => <>{i.name} {i.is_verified ? <Badge tone="ok">verified</Badge> : <Badge tone="warn">estimated</Badge>}</> }, { label: 'Grams', key: 'quantity_g' }, { label: 'kcal', key: 'kcal' }, { label: 'P', key: 'protein_g' }, { label: 'C', key: 'carbs_g' }, { label: 'F', key: 'fat_g' }, { label: 'Fibre', key: 'fibre_g' }]} /></Panel></div>)}</Async>);
}
function Attendance({ id }) {
  const st = useAsync(() => q(supabase.from('attendance_records').select('*').eq('client_id', id).order('check_in_at', { ascending: false }).limit(120)), [id]);
  return <Panel><Async state={st} empty="No attendance yet.">{(rows) => <Table rows={rows} cols={[{ label: 'Date', key: 'gym_date' }, { label: 'Check-in', render: (r) => fmtDT(r.check_in_at) }, { label: 'Check-out', render: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : <Badge tone="warn">open</Badge>) }]} />}</Async></Panel>;
}
function Notes({ id, canWrite }) {
  const toast = useToast(); const [f, setF] = useState({ note: '', kind: 'observation', is_private: true });
  const st = useAsync(() => q(supabase.from('trainer_notes').select('*').eq('client_id', id).order('created_at', { ascending: false })), [id]);
  const add = async (e) => { e.preventDefault(); try { await q(supabase.from('trainer_notes').insert({ client_id: id, ...f })); setF({ ...f, note: '' }); st.reload(); } catch (err) { toast(niceError(err)); } };
  return (<div className="pg">
    {canWrite && <Panel title="Add note"><form onSubmit={add}><div className="fgrid"><label>Type<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="observation">Daily observation</option><option value="feedback">Training feedback</option><option value="performance">Performance note</option><option value="suggestion">Improvement suggestion</option><option value="injury">Injury restriction</option></select></label>
      <label className="ck" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.is_private} onChange={(e) => setF({ ...f, is_private: e.target.checked })} />Private (client cannot see)</label></div>
      <textarea required rows="3" placeholder="Write a note…" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /><button className="btn p">Add note</button></form></Panel>}
    <Panel title="Notes"><Async state={st} empty="No notes yet.">{(rows) => <Table rows={rows} cols={[{ label: 'When', render: (n) => fmtDT(n.created_at) }, { label: 'Type', key: 'kind' }, { label: 'Note', key: 'note' }, { label: 'Visibility', render: (n) => (n.is_private ? 'Private' : 'Shared with client') }]} />}</Async></Panel></div>);
}

function Detail({ base, canNote }) {
  const { id } = useParams();
  const tenant = useTenant(); const [tab, setTab] = useState('overview'); const [range, setRange] = useState(defaultRange(30));
  const st = useAsync(async () => {
    const [profile, cp, med, memb, asg, dir] = await Promise.all([
      q(supabase.from('profiles').select('*').eq('id', id).single()), q(supabase.from('client_profiles').select('*').eq('id', id).maybeSingle()), q(supabase.from('client_medical').select('*').eq('client_id', id).maybeSingle()),
      q(supabase.from('client_memberships').select('*,plan:membership_plans(name)').eq('client_id', id).order('ends_on', { ascending: false }).limit(1)),
      q(supabase.from('trainer_assignments').select('*').eq('client_id', id).order('created_at', { ascending: false })), q(supabase.from('trainer_directory').select('id,full_name')),
    ]);
    return { profile, cp, med, membership: memb[0] || null, asg, trainers: Object.fromEntries(dir.map((t) => [t.id, t.full_name])) };
  }, [id]);
  return (
    <Page eyebrow="Client" title={st.data?.profile?.full_name || 'Client'} actions={<Link className="btn sm" to={base}>← Back</Link>}>
      <Async state={st}>{(d) => (<>
        <Tabs tabs={TABS.filter(([k]) => tenant.hasAny(TAB_FEATURE[k]))} value={tab} onChange={setTab} />
        {tab === 'overview' && <Overview d={d} />}
        {tab === 'progress' && <><RangePicker value={range} onChange={setRange} /><ProgressCharts clientId={id} range={range} /></>}
        {tab === 'workouts' && <Workouts id={id} />}{tab === 'nutrition' && <Nutrition id={id} />}{tab === 'attendance' && <Attendance id={id} />}
        {tab === 'notes' && <Notes id={id} canWrite={canNote} />}{tab === 'reports' && <ClientReports clientId={id} name={d.profile.full_name} />}</>)}</Async>
    </Page>
  );
}
export const AdminClient = () => <Detail base="/admin/clients" canNote={false} />;
export const TrainerClient = () => <Detail base="/trainer/clients" canNote />;
