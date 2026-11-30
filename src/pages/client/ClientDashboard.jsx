import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Kpi, Page, Panel, Progress, Table, useAsync } from '../../components/ui.jsx';
import { fmtD, fmtDT, fmtT, hrs, todayStr, ymd } from '../../lib/util';
import { Feature } from '../../components/Gate.jsx';

const dow = () => ((new Date().getDay() + 6) % 7) + 1;

export default function ClientDashboard() {
  const { user } = useAuth();
  const st = useAsync(async () => {
    const t = todayStr(); const day0 = t + 'T00:00:00+05:30'; const day1 = t + 'T23:59:59+05:30';
    const [mem, asg, plans, mealPlan, water, tgt, sleep, steps, att, weight, sess, notifs, logs] = await Promise.all([
      q(supabase.from('client_memberships').select('ends_on,plan:membership_plans(name)').eq('client_id', user.id).order('ends_on', { ascending: false }).limit(1)),
      q(supabase.from('trainer_assignments').select('trainer_id,status').eq('client_id', user.id).in('status', ['active', 'transferring', 'pending_handover']).limit(1)),
      q(supabase.from('workout_plans').select('id,name,start_date,end_date,training_days,workout_plan_exercises(id)').eq('client_id', user.id).eq('status', 'active').lte('start_date', t)),
      q(supabase.from('meal_plans').select('id,name').eq('client_id', user.id).lte('valid_from', t).order('valid_from', { ascending: false }).limit(1),),
      q(supabase.from('water_logs').select('amount_ml').eq('client_id', user.id).gte('logged_at', day0).lte('logged_at', day1)),
      q(supabase.from('water_targets').select('*').eq('client_id', user.id).maybeSingle()),
      q(supabase.from('sleep_logs').select('duration_min').eq('client_id', user.id).order('sleep_date', { ascending: false }).limit(1)),
      q(supabase.from('step_logs').select('steps').eq('client_id', user.id).eq('logged_on', t).maybeSingle()),
      q(supabase.from('attendance_records').select('check_in_at,check_out_at').eq('client_id', user.id).eq('gym_date', t).order('check_in_at', { ascending: false })),
      q(supabase.from('weight_logs').select('weight_kg,logged_on').eq('client_id', user.id).order('logged_on', { ascending: false }).limit(1)),
      q(supabase.from('training_sessions').select('starts_at').eq('client_id', user.id).eq('status', 'scheduled').gt('starts_at', new Date().toISOString()).order('starts_at').limit(3)),
      q(supabase.from('notifications').select('id,title,created_at').eq('user_id', user.id).is('read_at', null).order('created_at', { ascending: false }).limit(5)),
      q(supabase.from('meal_logs').select('meal_plan_item_id').eq('client_id', user.id).eq('logged_on', t).eq('completed', true)),
    ]);
    let trainer = null; if (asg[0]) trainer = (await q(supabase.from('trainer_directory').select('full_name').eq('id', asg[0].trainer_id).maybeSingle()))?.full_name;
    let assigned = null; let consumed = 0;
    if (mealPlan[0]) {
      assigned = await q(supabase.from('meal_plan_totals').select('kcal,protein_g').eq('meal_plan_id', mealPlan[0].id).is('meal_type', null).maybeSingle());
      if (logs.length) { const n = await q(supabase.from('meal_plan_item_nutrition').select('kcal').in('item_id', logs.map((l) => l.meal_plan_item_id))); consumed = n.reduce((a, x) => a + Number(x.kcal), 0); }
    }
    const todays = plans.filter((p) => (!p.end_date || p.end_date >= t) && (!p.training_days?.length || p.training_days.includes(dow())));
    return { mem: mem[0], asg: asg[0], trainer, todays, mealPlan: mealPlan[0], assigned, consumed, waterMl: water.reduce((a, w) => a + w.amount_ml, 0), tgt, sleep: sleep[0], steps: steps?.steps, att, weight: weight[0], sess, notifs };
  }, [user.id]);
  return (
    <Page eyebrow="Client" title="My dashboard">
      <Async state={st}>{(d) => { const open = d.att.find((a) => !a.check_out_at); const expiring = d.mem && d.mem.ends_on < ymd(new Date(Date.now() + 7 * 864e5));
        return (<>
          {d.asg?.status === 'pending_handover' && <div className="box" style={{ borderColor: 'var(--acc)', color: 'var(--fg)' }}>Your trainer change is in progress. Your new trainer starts once the handover is complete.</div>}
          <div className="kpis">
            <Feature f="clients.memberships"><Kpi label="Membership" value={d.mem?.plan?.name || 'None'} sub={d.mem ? `expires ${fmtD(d.mem.ends_on)}` : 'View plans'} to="/client/membership" /></Feature>
            <Feature f="trainers.assignment"><Kpi label="Trainer" value={d.trainer || 'Not assigned'} sub={!d.asg ? 'Find a trainer' : null} to="/client/trainer" /></Feature>
            <Feature f={['attendance.qr_checkin', 'attendance.qr_checkout']}><Kpi label="Today" value={open ? 'Inside gym' : d.att.length ? 'Checked out' : 'Not checked in'} sub={open ? `since ${fmtT(open.check_in_at)}` : 'Scan QR'} to="/client/scan" /></Feature>
            <Feature f="tracking.weight"><Kpi label="Weight" value={d.weight ? d.weight.weight_kg + ' kg' : '—'} sub={d.weight && fmtD(d.weight.logged_on)} to="/client/weight" /></Feature>
            <Feature f="tracking.steps"><Kpi label="Steps today" value={d.steps?.toLocaleString('en-IN') ?? '—'} sub={d.tgt ? `goal ${d.tgt.step_goal?.toLocaleString('en-IN')}` : null} to="/client/steps" /></Feature>
            <Kpi label="Last sleep" value={d.sleep ? hrs(d.sleep.duration_min) : '—'} sub={d.tgt ? `target ${hrs(d.tgt.sleep_target_min)}` : null} to="/client/sleep" />
          </div>
          {expiring && <div className="box">Your membership ends on {fmtD(d.mem.ends_on)}. Please renew at the front desk.</div>}
          <div className="g2">
            <Feature f="workouts.plans"><Panel title="Today's workout">{d.todays.length ? d.todays.map((p) => <p key={p.id}><b>{p.name}</b> · {p.workout_plan_exercises.length} exercises</p>) : <p className="mut">No workout scheduled today.</p>}<Link className="btn sm" to="/client/workout">Open workout</Link></Panel></Feature>
            <Feature f="nutrition.plans"><Panel title="Today's diet">{d.assigned ? (<><p>{d.mealPlan.name}</p><Progress value={d.consumed} max={d.assigned.kcal} /><p className="legend">{Math.round(d.consumed)} of {d.assigned.kcal} kcal · protein target {d.assigned.protein_g} g</p></>) : <p className="mut">No meal plan assigned yet.</p>}<Link className="btn sm" to="/client/diet">Open diet</Link></Panel></Feature>
            <Feature f="tracking.water"><Panel title="Water"><Progress value={d.waterMl} max={d.tgt?.target_ml || 0} /><p className="legend">{d.waterMl} ml {d.tgt ? `of ${d.tgt.target_ml} ml` : '(no target set by your trainer yet)'}</p><Link className="btn sm" to="/client/water">Log water</Link></Panel></Feature>
            <Feature f="management.calendar"><Panel title="Upcoming sessions"><Table rowKey="starts_at" rows={d.sess} empty="No upcoming sessions." cols={[{ label: 'When', render: (s) => fmtDT(s.starts_at) }]} /></Panel></Feature>
            <Panel title="Unread notifications"><Table rows={d.notifs} empty="You are all caught up." cols={[{ label: '', render: (n) => n.title }, { label: '', render: (n) => fmtDT(n.created_at) }]} /><Link className="btn sm" to="/client/notifications">All notifications</Link></Panel>
          </div></>); }}</Async>
    </Page>
  );
}
