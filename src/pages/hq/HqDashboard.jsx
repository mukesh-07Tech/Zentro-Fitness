import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Async, Kpi, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { Chart, Pie2 } from '../../components/Charts.jsx';
import { money, STATUS_LABEL } from '../../lib/entitlements';
import { fmtD, fmtDT } from '../../lib/util';
import { StatusBadge } from '../../components/Gate.jsx';
import { GymLink } from './hq.jsx';

export default function HqDashboard() {
  const st = useAsync(() => q(supabase.rpc('hq_dashboard')), []);
  return (
    <Page eyebrow="ZENTRO HQ" title="Platform overview" actions={<button className="btn sm" onClick={st.reload}>Refresh</button>}>
      <Async state={st}>{(d) => (<>
        <div className="kpis">
          <Kpi label="Registered gyms" value={d.gyms.total} sub={`${d.gyms.active} active`} to="/hq/gyms" />
          <Kpi label="Suspended gyms" value={d.gyms.suspended} to="/hq/gyms?status=suspended" />
          <Kpi label="Gyms on trial" value={d.gyms.trial} to="/hq/subscriptions?status=trial" />
          <Kpi label="Pending applications" value={d.gyms.pending_applications} sub={d.gyms.pending_applications ? <Link to="/hq/applications">Review</Link> : null} to="/hq/applications" />
          <Kpi label="Total users" value={d.users.clients + d.users.trainers + d.users.admins} sub={`${d.users.clients} clients · ${d.users.trainers} trainers · ${d.users.admins} admins`} to="/hq/users" />
          <Kpi label="Active subscriptions" value={d.subscriptions_by_status.active || 0} to="/hq/subscriptions?status=active" />
          <Kpi label="Expired subscriptions" value={d.subscriptions_by_status.expired || 0} to="/hq/subscriptions?status=expired" />
          <Kpi label="Monthly recurring revenue" value={money(d.mrr)} sub="billable subscriptions, trials excluded" to="/hq/billing" />
          <Kpi label="Annual recurring revenue" value={money(d.arr)} sub="MRR x 12" to="/hq/billing" />
          <Kpi label="Pending payments" value={money(d.pending_payments.total)} sub={`${d.pending_payments.count} open invoice${d.pending_payments.count === 1 ? '' : 's'}`} to="/hq/billing" />
        </div>
        <div className="g2">
          <Panel title="Collected revenue (verified payments, net of refunds)"><Chart type="bar" data={d.revenue_series} x="month" keys={[{ k: 'revenue', name: 'Revenue' }]} /></Panel>
          <Panel title="Gym growth"><Chart data={d.gym_growth} x="month" keys={[{ k: 'total', name: 'Total gyms' }, { k: 'new', name: 'New gyms' }]} /></Panel>
        </div>
        <div className="g2">
          <Panel title="Plan distribution"><Pie2 data={d.plan_distribution} empty="No subscriptions yet." /></Panel>
          <Panel title="Upcoming renewals (30 days)">
            <Table rows={d.upcoming_renewals} empty="No renewals due in the next 30 days." rowKey="gym_id" cols={[
              { label: 'Gym', render: (r) => <GymLink id={r.gym_id} name={r.gym} /> }, { label: 'Plan', key: 'plan' },
              { label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { label: 'Renews', render: (r) => fmtD(r.renews_on) }]} />
          </Panel>
        </div>
        <div className="g2">
          <Panel title="Recent registrations" right={<Link to="/hq/gyms">All gyms</Link>}>
            <Table rows={d.recent_registrations} empty="No gyms yet." cols={[
              { label: 'Gym', render: (r) => <GymLink id={r.id} name={r.name} /> }, { label: 'Plan', render: (r) => r.plan || '—' },
              { label: 'Status', key: 'status' }, { label: 'Registered', render: (r) => fmtD(r.created_at) }]} />
          </Panel>
          <Panel title="Recent payments" right={<Link to="/hq/billing">All payments</Link>}>
            <Table rows={d.recent_payments} empty="No payments yet." cols={[
              { label: 'Gym', key: 'gym' }, { label: 'Amount', render: (r) => money(r.amount) },
              { label: 'Status', render: (r) => (r.status === 'succeeded' && r.verified ? 'Collected' : r.status === 'succeeded' ? 'Unverified' : STATUS_LABEL[r.status] || r.status) }, { label: 'Date', render: (r) => fmtDT(r.created_at) }]} />
          </Panel>
        </div>
        <Panel title="Platform activity">
          <Table rows={d.recent_activity.map((a, i) => ({ ...a, id: i }))} empty="No staff activity yet." cols={[
            { label: 'Action', render: (r) => String(r.action).replace(/_/g, ' ') }, { label: 'Gym', render: (r) => r.gym || 'Platform' }, { label: 'When', render: (r) => fmtDT(r.created_at) }]} />
        </Panel>
      </>)}</Async>
    </Page>
  );
}
