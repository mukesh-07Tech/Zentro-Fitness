import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Kpi, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { Chart } from '../../components/Charts.jsx';
import { byDay, daysAgoStr, fmtT, todayStr } from '../../lib/util';
import { Feature } from '../../components/Gate.jsx';

export default function TrainerDashboard() {
  const { user } = useAuth();
  const st = useAsync(async () => {
    const today = todayStr(); const d7 = daysAgoStr(7); const d30 = daysAgoStr(30);
    const [asg, sess, reqs, att, comp, weights, noteSess] = await Promise.all([
      q(supabase.from('trainer_assignments').select('client_id,status,client:profiles!trainer_assignments_client_id_fkey(full_name)').eq('trainer_id', user.id).in('status', ['active', 'transferring'])),
      q(supabase.from('training_sessions').select('*,client:profiles!training_sessions_client_id_fkey(full_name)').eq('trainer_id', user.id).gte('starts_at', today + 'T00:00:00+05:30').lte('starts_at', today + 'T23:59:59+05:30').neq('status', 'cancelled').order('starts_at')),
      q(supabase.from('trainer_requests').select('id').eq('trainer_id', user.id).eq('status', 'pending')),
      q(supabase.from('attendance_records').select('client_id,gym_date,check_out_at').gte('gym_date', d30)),
      q(supabase.from('workout_completions').select('completed_on,completed').gte('completed_on', d7)),
      q(supabase.from('weight_logs').select('client_id,logged_on,weight_kg').gte('logged_on', d30).order('logged_on')),
      q(supabase.from('training_sessions').select('id').eq('trainer_id', user.id).eq('status', 'scheduled').gt('starts_at', new Date().toISOString())),
    ]);
    const ids = asg.map((a) => a.client_id);
    const recent = new Set(att.filter((a) => a.gym_date >= d7).map((a) => a.client_id));
    const attention = asg.filter((a) => !recent.has(a.client_id));
    const wmap = new Map(); weights.filter((w) => ids.includes(w.client_id)).forEach((w) => { const e = wmap.get(w.client_id) || { first: w.weight_kg }; e.last = w.weight_kg; wmap.set(w.client_id, e); });
    return { asg, sess, reqs: reqs.length, upcoming: noteSess.length, attention, att: byDay(att.filter((a) => ids.includes(a.client_id)), 'gym_date').map((r) => ({ date: r.date, checkins: r.value })),
      comp: byDay(comp, 'completed_on', (c) => (c.completed ? 1 : 0)).map((r) => ({ date: r.date, exercises: r.value })), present: att.filter((a) => a.gym_date === today && !a.check_out_at && ids.includes(a.client_id)).length,
      weight: asg.map((a) => ({ name: a.client?.full_name, change: wmap.get(a.client_id) ? +(wmap.get(a.client_id).last - wmap.get(a.client_id).first).toFixed(1) : null })).filter((x) => x.change != null) };
  }, [user.id]);
  return (
    <Page eyebrow="Trainer" title="Dashboard">
      <Async state={st}>{(d) => (<>
        <div className="kpis">
          <Kpi label="Assigned clients" value={d.asg.length} to="/trainer/clients" />
          <Kpi label="Sessions today" value={d.sess.length} sub={`${d.sess.filter((s) => s.status === 'completed').length} completed`} to="/trainer/calendar" />
          <Kpi label="Upcoming sessions" value={d.upcoming} to="/trainer/calendar" />
          <Feature f="trainers.assignment"><Kpi label="Pending requests" value={d.reqs} to="/trainer/requests" /></Feature>
          <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Kpi label="Clients inside now" value={d.present} to="/trainer/attendance" /></Feature>
          <Kpi label="Need attention" value={d.attention.length} sub="no check-in in 7 days" to="/trainer/clients" />
        </div>
        <div className="g2">
          <Feature f="management.calendar"><Panel title="Today's sessions"><Table rows={d.sess} empty="No sessions today." cols={[{ label: 'Time', render: (s) => fmtT(s.starts_at) }, { label: 'Client', render: (s) => s.client?.full_name }, { label: 'Status', key: 'status' }]} /></Panel></Feature>
          <Panel title="Clients requiring attention"><Table rowKey="client_id" rows={d.attention} empty="Everyone has trained this week." cols={[{ label: 'Client', render: (a) => <Link to={`/trainer/clients/${a.client_id}`}>{a.client?.full_name}</Link> }]} /></Panel>
          <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Panel title="Client attendance (30 days)"><Chart type="bar" data={d.att} keys={[{ k: 'checkins', name: 'Check-ins' }]} /></Panel></Feature>
          <Feature f="workouts.tracking"><Panel title="Workout completion (7 days)"><Chart type="bar" data={d.comp} keys={[{ k: 'exercises', name: 'Exercises done' }]} /></Panel></Feature>
          <Feature f="tracking.weight"><Panel title="Client weight change, 30 days (kg)"><Chart type="bar" x="name" data={d.weight} keys={[{ k: 'change', name: 'Change' }]} empty="No weight entries yet." /></Panel></Feature>
        </div></>)}</Async>
    </Page>
  );
}
