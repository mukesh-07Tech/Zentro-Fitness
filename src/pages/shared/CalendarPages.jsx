import { useEffect, useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import Calendar from '../../components/Calendar.jsx';
import { Modal, Page, useToast } from '../../components/ui.jsx';
import { isoFromLocal, toLocalInput, ymd } from '../../lib/util';

const isoDow = (d) => ((d.getDay() + 6) % 7) + 1;
const range = (from, to) => [from.toISOString(), to.toISOString()];
const defStart = (d) => { const x = new Date(d); x.setHours(7, 0, 0, 0); return toLocalInput(x.toISOString()); };
const defEnd = (d) => { const x = new Date(d); x.setHours(8, 0, 0, 0); return toLocalInput(x.toISOString()); };

const evItems = (rows) => rows.map((e) => ({ id: 'e' + e.id, start: e.starts_at, end: e.ends_at, title: e.title, kind: e.kind, raw: { ...e, type: 'event' } }));

// Generic session form used by admin and trainer.
function SessionModal({ open, onClose, initial, clients, trainers, onSaved, trainerId }) {
  const toast = useToast();
  const [f, setF] = useState({});
  useEffect(() => { if (open) setF(initial || {}); }, [open, initial]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const row = { client_id: f.client_id, starts_at: isoFromLocal(f.starts), ends_at: isoFromLocal(f.ends), status: f.status || 'scheduled' };
      if (trainers) row.trainer_id = f.trainer_id; else row.trainer_id = trainerId;
      if (!row.client_id || !row.starts_at || !row.ends_at) throw new Error('Fill in client, start and end');
      if (new Date(row.ends_at) <= new Date(row.starts_at)) throw new Error('End must be after start');
      const res = f.id ? await supabase.from('training_sessions').update(row).eq('id', f.id) : await supabase.from('training_sessions').insert(row);
      if (res.error) throw res.error;
      toast('Session saved. The client was notified.'); onSaved(); onClose();
    } catch (err) { toast(niceError(err)); }
  };
  const cancel = async () => { const { error } = await supabase.from('training_sessions').update({ status: 'cancelled' }).eq('id', f.id); if (error) toast(niceError(error)); else { toast('Session cancelled'); onSaved(); onClose(); } };
  return (
    <Modal open={open} onClose={onClose} title={f.id ? 'Session' : 'New session'}>
      <form onSubmit={save}>
        {trainers && <label>Trainer<select required value={f.trainer_id || ''} onChange={(e) => setF({ ...f, trainer_id: e.target.value })}><option value="">Choose…</option>{trainers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></label>}
        <label>Client<select required value={f.client_id || ''} onChange={(e) => setF({ ...f, client_id: e.target.value })}><option value="">Choose…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>
        <div className="fgrid"><label>Start<input type="datetime-local" required value={f.starts || ''} onChange={(e) => setF({ ...f, starts: e.target.value })} /></label><label>End<input type="datetime-local" required value={f.ends || ''} onChange={(e) => setF({ ...f, ends: e.target.value })} /></label></div>
        {f.id && <label>Status<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>}
        <div className="row"><button className="btn p">Save</button>{f.id && f.status !== 'cancelled' && <button type="button" className="btn danger" onClick={cancel}>Cancel session</button>}</div>
      </form>
    </Modal>
  );
}
const sessionToForm = (s) => ({ id: s.id, client_id: s.client_id, trainer_id: s.trainer_id, status: s.status, starts: toLocalInput(s.starts_at), ends: toLocalInput(s.ends_at) });

function EventModal({ open, onClose, initial, onSaved }) {
  const toast = useToast(); const [f, setF] = useState({});
  useEffect(() => { if (open) setF(initial || {}); }, [open, initial]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const row = { title: f.title, kind: f.kind || 'event', starts_at: isoFromLocal(f.starts), ends_at: isoFromLocal(f.ends), description: f.description || null, trainer_id: f.trainer_id || null };
      const res = f.id ? await supabase.from('gym_events').update(row).eq('id', f.id) : await supabase.from('gym_events').insert(row);
      if (res.error) throw res.error; toast('Saved'); onSaved(); onClose();
    } catch (err) { toast(niceError(err)); }
  };
  const del = async () => { const { error } = await supabase.from('gym_events').delete().eq('id', f.id); if (error) toast(niceError(error)); else { onSaved(); onClose(); } };
  return (
    <Modal open={open} onClose={onClose} title={f.id ? 'Edit event' : 'New event'}>
      <form onSubmit={save}>
        <label>Title<input required value={f.title || ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label>Type<select value={f.kind || 'event'} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="event">Event</option><option value="class">Group class</option><option value="holiday">Holiday</option><option value="program">Special program</option></select></label>
        <div className="fgrid"><label>Start<input type="datetime-local" required value={f.starts || ''} onChange={(e) => setF({ ...f, starts: e.target.value })} /></label><label>End<input type="datetime-local" required value={f.ends || ''} onChange={(e) => setF({ ...f, ends: e.target.value })} /></label></div>
        <label>Notes<textarea rows="2" value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <div className="row"><button className="btn p">Save</button>{f.id && <button type="button" className="btn danger" onClick={del}>Delete</button>}</div>
      </form>
    </Modal>
  );
}

export function AdminCalendar() {
  const [key, setKey] = useState(0); const [filter, setFilter] = useState('');
  const [people, setPeople] = useState({ trainers: [], clients: [] });
  const [sm, setSm] = useState(null); const [em, setEm] = useState(null);
  useEffect(() => { (async () => {
    const [p, r] = await Promise.all([q(supabase.from('profiles').select('id,full_name,requested_role').eq('approval_status', 'approved')), q(supabase.from('user_roles').select('user_id,role'))]);
    const role = new Map(r.map((x) => [x.user_id, x.role]));
    setPeople({ trainers: p.filter((x) => role.get(x.id) === 'trainer'), clients: p.filter((x) => role.get(x.id) === 'client') });
  })(); }, []);
  const names = Object.fromEntries([...people.trainers, ...people.clients].map((x) => [x.id, x.full_name]));
  const load = async (from, to) => {
    const [a, b] = range(from, to);
    const [ev, ss] = await Promise.all([q(supabase.from('gym_events').select('*').gte('starts_at', a).lt('starts_at', b)), q(supabase.from('training_sessions').select('*').gte('starts_at', a).lt('starts_at', b).neq('status', 'cancelled'))]);
    const sess = ss.filter((s) => !filter || s.trainer_id === filter).map((s) => ({ id: 's' + s.id, start: s.starts_at, end: s.ends_at, kind: 'session', title: `${names[s.trainer_id] || 'Trainer'} · ${names[s.client_id] || 'Client'}`, raw: { ...s, type: 'session' } }));
    return [...evItems(ev), ...sess];
  };
  return (
    <Page eyebrow="Admin" title="Gym calendar" actions={<><select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 'auto' }} aria-label="Trainer availability filter"><option value="">All trainers</option>{people.trainers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select>
      <button className="btn sm" onClick={() => setSm({ starts: defStart(new Date()), ends: defEnd(new Date()) })}>New session</button><button className="btn p sm" onClick={() => setEm({ starts: defStart(new Date()), ends: defEnd(new Date()) })}>New event</button></>}>
      <Calendar load={load} reloadKey={key + filter} onSlot={(d) => setEm({ starts: defStart(d), ends: defEnd(d) })}
        onItem={(it) => it.raw.type === 'event' ? setEm({ ...it.raw, starts: toLocalInput(it.raw.starts_at), ends: toLocalInput(it.raw.ends_at) }) : setSm(sessionToForm(it.raw))} />
      <EventModal open={!!em} initial={em} onClose={() => setEm(null)} onSaved={() => setKey((k) => k + 1)} />
      <SessionModal open={!!sm} initial={sm} clients={people.clients} trainers={people.trainers} onClose={() => setSm(null)} onSaved={() => setKey((k) => k + 1)} />
    </Page>
  );
}

export function TrainerCalendar() {
  const { user } = useAuth(); const [key, setKey] = useState(0); const [clients, setClients] = useState([]); const [sm, setSm] = useState(null);
  useEffect(() => { (async () => {
    const a = await q(supabase.from('trainer_assignments').select('client:profiles!trainer_assignments_client_id_fkey(id,full_name)').eq('trainer_id', user.id).eq('status', 'active'));
    setClients(a.map((x) => x.client).filter(Boolean));
  })(); }, [user.id]);
  const names = Object.fromEntries(clients.map((c) => [c.id, c.full_name]));
  const load = async (from, to) => {
    const [a, b] = range(from, to);
    const [ev, ss] = await Promise.all([q(supabase.from('gym_events').select('*').gte('starts_at', a).lt('starts_at', b)), q(supabase.from('training_sessions').select('*').eq('trainer_id', user.id).gte('starts_at', a).lt('starts_at', b).neq('status', 'cancelled'))]);
    return [...evItems(ev), ...ss.map((s) => ({ id: 's' + s.id, start: s.starts_at, end: s.ends_at, kind: 'session', title: names[s.client_id] || 'Client session', raw: { ...s, type: 'session' } }))];
  };
  return (
    <Page eyebrow="Trainer" title="My calendar" actions={<button className="btn p sm" onClick={() => setSm({ starts: defStart(new Date()), ends: defEnd(new Date()) })}>Schedule session</button>}>
      <p className="legend">You can schedule sessions only for clients you are fully assigned to. Overlapping sessions are rejected.</p>
      <Calendar load={load} reloadKey={key + clients.length} onSlot={(d) => setSm({ starts: defStart(d), ends: defEnd(d) })} onItem={(it) => it.raw.type === 'session' && setSm(sessionToForm(it.raw))} />
      <SessionModal open={!!sm} initial={sm} clients={clients} trainerId={user.id} onClose={() => setSm(null)} onSaved={() => setKey((k) => k + 1)} />
    </Page>
  );
}

export function ClientCalendar() {
  const { user } = useAuth();
  const load = async (from, to, view) => {
    const [a, b] = range(from, to); const f = ymd(from); const t = ymd(to);
    const [ev, ss, mem, plans, rem] = await Promise.all([
      q(supabase.from('gym_events').select('*').gte('starts_at', a).lt('starts_at', b)),
      q(supabase.from('training_sessions').select('*').eq('client_id', user.id).gte('starts_at', a).lt('starts_at', b).neq('status', 'cancelled')),
      q(supabase.from('client_memberships').select('id,starts_on,ends_on,plan:membership_plans(name)').eq('client_id', user.id)),
      q(supabase.from('workout_plans').select('id,name,start_date,end_date,training_days').eq('client_id', user.id).eq('status', 'active')),
      q(supabase.from('reminder_schedules').select('id,kind,label,local_time').eq('client_id', user.id).eq('enabled', true)),
    ]);
    const out = [...evItems(ev), ...ss.map((s) => ({ id: 's' + s.id, start: s.starts_at, end: s.ends_at, kind: 'session', title: 'Training session', raw: s }))];
    mem.forEach((m) => { [[m.starts_on, 'starts'], [m.ends_on, 'expires']].forEach(([d, w]) => { if (d >= f && d <= t) out.push({ id: `m${m.id}${w}`, start: d + 'T09:00:00+05:30', title: `${m.plan?.name || 'Membership'} ${w}`, kind: 'membership', allDay: true }); }); });
    const days = []; for (let d = new Date(from); d < to; d.setDate(d.getDate() + 1)) days.push(new Date(d));
    plans.forEach((p) => days.forEach((d) => { const s = ymd(d); if (s >= p.start_date && (!p.end_date || s <= p.end_date) && (!p.training_days?.length || p.training_days.includes(isoDow(d)))) out.push({ id: `w${p.id}${s}`, start: s + 'T06:00:00+05:30', title: 'Workout: ' + p.name, kind: 'class', allDay: true }); }));
    if (view !== 'month') rem.forEach((r) => days.forEach((d) => { const s = ymd(d); out.push({ id: `r${r.id}${s}`, start: `${s}T${r.local_time}+05:30`, title: r.label || r.kind, kind: ['breakfast', 'lunch', 'dinner', 'snack', 'meal'].includes(r.kind) ? 'meal' : 'reminder' }); }));
    return out;
  };
  return (<Page eyebrow="Client" title="My calendar"><Calendar load={load} /><p className="legend">Shows your sessions, gym events, membership dates, workout days and (in week and day views) meal and reminder times.</p></Page>);
}
