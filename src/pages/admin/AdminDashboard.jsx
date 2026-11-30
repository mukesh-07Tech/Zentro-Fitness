import { useEffect, useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { Async, Kpi, Page, Panel, RangePicker, Table, defaultRange, useAsync } from '../../components/ui.jsx';
import { Chart, Pie2 } from '../../components/Charts.jsx';
import { byDay, byMonth, fmtDT } from '../../lib/util';
import PlatformAnnouncements from '../../components/PlatformAnnouncements.jsx';
import { Feature } from '../../components/Gate.jsx';

export default function AdminDashboard() {
  const [range, setRange] = useState(defaultRange(182));
  const ov = useAsync(() => q(supabase.rpc('admin_overview')), []);
  const data = useAsync(async () => {
    const [reg, att, mem, perf, pay, present] = await Promise.all([
      q(supabase.from('profiles').select('created_at,requested_role,approval_status').gte('created_at', range.from + 'T00:00:00+05:30').lte('created_at', range.to + 'T23:59:59+05:30')),
      q(supabase.from('attendance_records').select('gym_date').gte('gym_date', range.from).lte('gym_date', range.to)),
      q(supabase.from('client_memberships').select('status,ends_on,plan:membership_plans(name)')),
      q(supabase.rpc('admin_trainer_performance')),
      q(supabase.from('payments').select('paid_at,amount_inr').gte('paid_at', range.from + 'T00:00:00+05:30').lte('paid_at', range.to + 'T23:59:59+05:30')),
      q(supabase.from('attendance_records').select('id,check_in_at,client:profiles!attendance_records_client_id_fkey(full_name),trainer:profiles!attendance_records_trainer_id_fkey(full_name)').is('check_out_at', null).eq('missed', false)),
    ]);
    let cum = 0;
    const growth = byMonth(reg.filter((r) => r.requested_role === 'client' && r.approval_status !== 'rejected'), 'created_at').map((m) => ({ date: m.date, new: m.value, total: (cum += m.value) }));
    const plans = {}; mem.filter((m) => m.status === 'active').forEach((m) => { const n = m.plan?.name || 'Unknown'; plans[n] = (plans[n] || 0) + 1; });
    const rev = {}; pay.forEach((p) => { const k = p.paid_at.slice(0, 7); rev[k] = (rev[k] || 0) + Number(p.amount_inr); });
    return { reg: byMonth(reg, 'created_at'), growth, att: byDay(att, 'gym_date').map((r) => ({ date: r.date, checkins: r.value })), plans: Object.entries(plans).map(([name, value]) => ({ name, value })), perf, revenue: Object.entries(rev).sort().map(([date, value]) => ({ date, revenue: value })), present };
  }, [range.from, range.to]);

  useEffect(() => {
    const ch = supabase.channel('admin-att').on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_records' }, () => { ov.reload(); data.reload(); }).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Page eyebrow="Admin" title="Dashboard" actions={<RangePicker value={range} onChange={setRange} />}>
      <PlatformAnnouncements />
      <Async state={ov}>{(o) => (
        <div className="kpis">
          <Kpi label="Clients" value={o.clients_total} sub={`${o.clients_active} active`} to="/admin/clients" />
          <Kpi label="Pending clients" value={o.pending_clients} to="/admin/approvals?role=client" />
          <Kpi label="Trainers" value={o.trainers_total} sub={`${o.trainers_active} with clients`} to="/admin/trainers" />
          <Kpi label="Pending trainers" value={o.pending_trainers} to="/admin/approvals?role=trainer" />
          <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Kpi label="Check-ins today" value={o.checkins_today} to="/admin/attendance" /></Feature>
          <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Kpi label="Check-outs today" value={o.checkouts_today} to="/admin/attendance?filter=checked_out" /></Feature>
          <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Kpi label="Inside now" value={o.present_now} to="/admin/attendance?filter=present" /></Feature>
          <Feature f="clients.memberships"><Kpi label="Expired memberships" value={o.expired_memberships} to="/admin/clients" /></Feature>
        </div>)}</Async>
      <Async state={data}>{(d) => (<>
        <div className="g2">
          <Feature f="clients.memberships"><Panel title="Membership distribution (active)"><Pie2 data={d.plans} empty="No active memberships yet." /></Panel></Feature>
          <Feature f="dashboard.widgets_advanced"><Panel title="Client growth"><Chart data={d.growth} keys={[{ k: 'total', name: 'Total registered' }, { k: 'new', name: 'New per month' }]} empty="No registrations in this period." /></Panel></Feature>
          <Feature f="attendance.analytics"><Panel title="Daily attendance (check-ins)"><Chart type="bar" data={d.att} keys={[{ k: 'checkins', name: 'Check-ins' }]} /></Panel></Feature>
          <Feature f="dashboard.widgets_advanced"><Panel title="Registration trend"><Chart type="bar" data={d.reg} keys={[{ k: 'value', name: 'Registrations' }]} /></Panel></Feature>
          <Feature f="trainers.performance"><Panel title="Trainer performance (last 30 days)"><Chart type="bar" x="name" data={d.perf} keys={[{ k: 'clients', name: 'Clients' }, { k: 'sessions_completed', name: 'Sessions done' }, { k: 'checkins_30d', name: 'Client check-ins' }]} empty="No trainers yet." /></Panel></Feature>
          <Feature f="dashboard.business_analytics"><Panel title="Revenue (₹, from recorded payments)"><Chart type="bar" data={d.revenue} keys={[{ k: 'revenue', name: 'Revenue' }]} empty="No payments recorded. Add them under Payments." /></Panel></Feature>
        </div>
        <Feature f={['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout']}><Panel title="Currently inside the gym"><Table rows={d.present} empty="Nobody is checked in." cols={[{ label: 'Client', render: (r) => r.client?.full_name }, { label: 'Trainer', render: (r) => r.trainer?.full_name }, { label: 'Since', render: (r) => fmtDT(r.check_in_at) }]} /></Panel></Feature></>)}</Async>
    </Page>
  );
}
