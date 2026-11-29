import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { hrs } from '../../lib/util';

const KINDS = [['water', 'Water'], ['breakfast', 'Breakfast'], ['snack', 'Snack'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['gym', 'Gym session'], ['sleep', 'Sleep']];

export default function Targets() {
  const { user } = useAuth(); const toast = useToast(); const [client, setClient] = useState('');
  const clients = useAsync(async () => (await q(supabase.from('trainer_assignments').select('client:profiles!trainer_assignments_client_id_fkey(id,full_name)').eq('trainer_id', user.id).eq('status', 'active'))).map((a) => a.client).filter(Boolean), [user.id]);
  const st = useAsync(async () => {
    if (!client) return null;
    const [t, rem, att] = await Promise.all([q(supabase.from('water_targets').select('*').eq('client_id', client).maybeSingle()), q(supabase.from('reminder_schedules').select('*').eq('client_id', client).order('local_time')),
      Promise.all([q(supabase.from('water_logs').select('amount_ml,logged_at').eq('client_id', client).gte('logged_at', new Date(Date.now() - 7 * 864e5).toISOString())), q(supabase.from('sleep_logs').select('duration_min').eq('client_id', client).order('sleep_date', { ascending: false }).limit(7))])]);
    return { t: t || { target_ml: 3000, sleep_target_min: 480, step_goal: 8000, reminder_every_min: 120 }, rem, water: att[0], sleep: att[1] };
  }, [client]);
  const [f, setF] = useState(null); const [r, setR] = useState({ kind: 'water', local_time: '06:00', label: '' });
  const run = async (fn, ok) => { try { await fn(); toast(ok); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Trainer" title="Targets & reminders">
      <Async state={clients} empty="No active clients yet.">{(list) => <label style={{ maxWidth: 340 }}>Client<select value={client} onChange={(e) => { setClient(e.target.value); setF(null); }}><option value="">Choose…</option>{list.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>}</Async>
      {client && <Async state={st}>{(d) => { const t = f || d.t; const set = (k) => (e) => setF({ ...t, [k]: Number(e.target.value) });
        const avgWater = d.water.length ? Math.round(d.water.reduce((a, w) => a + w.amount_ml, 0) / 7) : null; const avgSleep = d.sleep.length ? Math.round(d.sleep.reduce((a, s) => a + s.duration_min, 0) / d.sleep.length) : null;
        return (<div className="g2">
          <Panel title="Daily targets"><div className="fgrid"><label>Water target (ml)<input type="number" min="500" max="10000" value={t.target_ml} onChange={set('target_ml')} /></label><label>Water reminder every (min)<input type="number" min="15" value={t.reminder_every_min || ''} onChange={set('reminder_every_min')} /></label>
            <label>Recommended sleep (min)<input type="number" min="240" max="720" value={t.sleep_target_min} onChange={set('sleep_target_min')} /></label><label>Daily step goal<input type="number" min="1000" value={t.step_goal} onChange={set('step_goal')} /></label></div>
            <p className="legend">Last 7 days: average water {avgWater ?? '—'} ml/day · average sleep {avgSleep != null ? hrs(avgSleep) : '—'}</p>
            <button className="btn p" onClick={() => run(() => q(supabase.from('water_targets').upsert({ client_id: client, target_ml: t.target_ml, reminder_every_min: t.reminder_every_min || null, sleep_target_min: t.sleep_target_min, step_goal: t.step_goal, set_by: user.id })), 'Targets saved')}>Save targets</button></Panel>
          <Panel title="Reminder schedule" right={<button className="btn sm" onClick={() => run(() => q(supabase.rpc('apply_default_reminders', { p_client: client })), 'Default schedule added')}>Add default schedule</button>}>
            <Table rows={d.rem} empty="No reminders. Add the default schedule or create your own." cols={[{ label: 'Time', render: (x) => x.local_time.slice(0, 5) }, { label: 'Type', key: 'kind' }, { label: 'Label', render: (x) => x.label || '—' }, { label: 'Status', render: (x) => <Badge tone={x.enabled ? 'ok' : ''}>{x.enabled ? 'on' : 'off'}</Badge> },
              { label: '', render: (x) => <div className="row"><button className="btn sm" onClick={() => run(() => q(supabase.from('reminder_schedules').update({ enabled: !x.enabled }).eq('id', x.id)), 'Updated')}>{x.enabled ? 'Turn off' : 'Turn on'}</button><button className="btn danger sm" onClick={() => run(() => q(supabase.from('reminder_schedules').delete().eq('id', x.id)), 'Removed')}>Delete</button></div> }]} />
            <form className="row" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); run(() => q(supabase.from('reminder_schedules').insert({ client_id: client, kind: r.kind, local_time: r.local_time, label: r.label || null, set_by: user.id })), 'Reminder added'); }}>
              <label>Type<select value={r.kind} onChange={(e) => setR({ ...r, kind: e.target.value })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label>Time<input type="time" required value={r.local_time} onChange={(e) => setR({ ...r, local_time: e.target.value })} /></label>
              <label>Label<input value={r.label} onChange={(e) => setR({ ...r, label: e.target.value })} placeholder="optional" /></label><button className="btn">Add</button></form>
            <p className="legend">Times use the client's own timezone. Clients can switch individual reminder types off in their settings.</p></Panel></div>); }}</Async>}
    </Page>
  );
}
