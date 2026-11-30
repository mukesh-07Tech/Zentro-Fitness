import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { ActionMenu, Async, Badge, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { daysAgoStr, fmtD, todayStr } from '../../lib/util';

export default function MyClients() {
  const { user } = useAuth(); const [f, setF] = useState({});
  const navigate = useNavigate();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const hasFilter = Object.values(f).some(Boolean);
  const st = useAsync(async () => {
    const asg = await q(supabase.from('trainer_assignments').select('client_id,status,client:profiles!trainer_assignments_client_id_fkey(full_name,phone,client_profiles(age,fitness_goal,experience_level))').eq('trainer_id', user.id).in('status', ['active', 'transferring']));
    const ids = asg.map((a) => a.client_id); if (!ids.length) return [];
    const [mem, att] = await Promise.all([q(supabase.from('client_memberships').select('client_id,ends_on,plan:membership_plans(name)').in('client_id', ids).order('ends_on', { ascending: false })), q(supabase.from('attendance_records').select('client_id,gym_date,check_out_at').in('client_id', ids).gte('gym_date', daysAgoStr(7)))]);
    return asg.map((a) => { const m = mem.find((x) => x.client_id === a.client_id); const t = att.filter((x) => x.client_id === a.client_id); return { ...a, name: a.client?.full_name, goal: a.client?.client_profiles?.fitness_goal || '', level: a.client?.client_profiles?.experience_level || '', plan: m?.plan?.name || '', ends: m?.ends_on || null, activeMem: !!m && m.ends_on >= todayStr(), today: t.some((x) => x.gym_date === todayStr()), week: t.length }; });
  }, [user.id]);
  return (
    <Page eyebrow="Trainer" title="My clients">
      <Async state={st} empty="No clients assigned yet. Accept a request to get started.">{(rows) => {
        const plans = [...new Set(rows.map((r) => r.plan).filter(Boolean))];
        const list = rows.filter((r) => (!f.q || r.name?.toLowerCase().includes(f.q.toLowerCase())) && (!f.plan || r.plan === f.plan) && (!f.goal || r.goal.toLowerCase().includes(f.goal.toLowerCase())) && (!f.level || r.level === f.level)
          && (!f.active || (f.active === 'yes') === r.activeMem) && (!f.att || (f.att === 'today') === r.today) && (!f.exp || (r.ends && r.ends <= daysAgoStr(-Number(f.exp)))) && (!f.train || r.status === f.train));
        return (<>
          <div className="filter-bar" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, background: 'rgba(255,255,255,0.02)', padding: 12, borderRadius: 8, border: '1px solid var(--line)', marginBottom: 16 }}>
            <input placeholder="Search name…" value={f.q || ''} onChange={set('q')} aria-label="Name" />
            <select value={f.plan || ''} onChange={set('plan')} aria-label="Plan"><option value="">Any plan</option>{plans.map((p) => <option key={p}>{p}</option>)}</select>
            <input placeholder="Search goal…" value={f.goal || ''} onChange={set('goal')} aria-label="Goal" />
            <select value={f.level || ''} onChange={set('level')} aria-label="Level"><option value="">Any level</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select>
            <select value={f.active || ''} onChange={set('active')} aria-label="Membership"><option value="">Any membership</option><option value="yes">Active</option><option value="no">Inactive</option></select>
            <select value={f.att || ''} onChange={set('att')} aria-label="Attendance"><option value="">Any attendance</option><option value="today">Present today</option><option value="no">Not today</option></select>
            <select value={f.exp || ''} onChange={set('exp')} aria-label="Expiry"><option value="">Any expiry</option><option value="7">Expires in 7 days</option><option value="30">Expires in 30 days</option></select>
            <select value={f.train || ''} onChange={set('train')} aria-label="Training status"><option value="">Any status</option><option value="active">Training</option><option value="transferring">Transferring out</option></select>
            {hasFilter && <button className="btn sm ghost" onClick={() => setF({})} style={{ gridColumn: '1 / -1', justifySelf: 'start' }}>Reset filters</button>}
          </div>
          <Panel><Table rowKey="client_id" rows={list} empty="No clients match these filters." cols={[{ label: 'Client', render: (r) => <Link to={`/trainer/clients/${r.client_id}`}>{r.name}</Link> }, { label: 'Plan', render: (r) => r.plan || '—' }, { label: 'Expires', render: (r) => fmtD(r.ends) }, { label: 'Goal', render: (r) => r.goal || '—' }, { label: 'Level', render: (r) => r.level || '—' },
            { label: 'Today', render: (r) => (r.today ? <Badge tone="ok">present</Badge> : '—') }, { label: 'Visits (7d)', key: 'week' }, { label: 'Status', render: (r) => <Badge tone={r.status === 'active' ? 'ok' : 'warn'}>{r.status === 'active' ? 'training' : 'transferring'}</Badge> },
            { label: '', render: (r) => <ActionMenu items={[{ label: 'Client detail', onClick: () => navigate(`/trainer/clients/${r.client_id}`) }, { label: 'Assign workout', onClick: () => navigate(`/trainer/workouts`) }, { label: 'Nutrition plan', onClick: () => navigate(`/trainer/nutrition`) }]} /> }]} /></Panel></>);
      }}</Async>
    </Page>
  );
}
