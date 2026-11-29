import { useMemo, useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Modal, Page, Panel, SelectAdd, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtD, signedMap, todayStr } from '../../lib/util';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];

export default function WorkoutBuilder() {
  const { user } = useAuth(); const toast = useToast();
  const [client, setClient] = useState(''); const [plan, setPlan] = useState({ name: '', category: '', difficulty: '', start_date: todayStr(), end_date: '', training_days: [], notes: '' });
  const [items, setItems] = useState([]); const [pick, setPick] = useState(null); const [filter, setFilter] = useState({ q: '', cat: '' }); const [busy, setBusy] = useState(false);
  const base = useAsync(async () => {
    const [asg, ex, cats] = await Promise.all([
      q(supabase.from('trainer_assignments').select('status,client:profiles!trainer_assignments_client_id_fkey(id,full_name)').eq('trainer_id', user.id).in('status', ['active', 'transferring'])),
      q(supabase.from('exercises').select('*,category:exercise_categories(name)').eq('is_active', true).order('name')), q(supabase.from('exercise_categories').select('*').order('name')),
    ]);
    const urls = await signedMap('exercise-media', ex.map((e) => e.image_path));
    return { asg, ex: ex.map((e) => ({ ...e, img: urls[e.image_path] })), cats };
  }, [user.id]);
  const existing = useAsync(() => (client ? q(supabase.from('workout_plans').select('*').eq('client_id', client).order('created_at', { ascending: false })) : Promise.resolve([])), [client]);
  const list = useMemo(() => (base.data?.ex || []).filter((e) => (!filter.q || e.name.toLowerCase().includes(filter.q.toLowerCase()) || (e.muscle_group || '').toLowerCase().includes(filter.q.toLowerCase())) && (!filter.cat || e.category_id === filter.cat)), [base.data, filter]);
  const chosen = base.data?.asg.find((a) => a.client?.id === client);
  const locked = chosen && chosen.status !== 'active';

  const save = async () => {
    if (!client || !plan.name || !items.length) return toast('Choose a client, name the plan and add at least one exercise.');
    setBusy(true);
    try {
      const p = await q(supabase.from('workout_plans').insert({ client_id: client, trainer_id: user.id, name: plan.name, category: plan.category || null, difficulty: plan.difficulty || null, start_date: plan.start_date, end_date: plan.end_date || null, training_days: plan.training_days, notes: plan.notes || null }).select('id').single());
      await q(supabase.from('workout_plan_exercises').insert(items.map((i, n) => ({ plan_id: p.id, exercise_id: i.exercise.id, position: n, sets: i.sets || null, reps: i.reps || null, weight_kg: i.weight_kg || null, duration_sec: i.duration_sec || null, rest_sec: i.rest_sec || null, rounds: i.rounds || null, instructions: i.instructions || null }))));
      toast('Workout assigned. The client was notified.'); setItems([]); setPlan({ ...plan, name: '', notes: '' }); existing.reload();
    } catch (e) { toast(niceError(e)); }
    setBusy(false);
  };
  const archive = async (p) => { const { error } = await supabase.from('workout_plans').update({ status: 'archived' }).eq('id', p.id); if (error) toast(niceError(error)); else existing.reload(); };

  return (
    <Page eyebrow="Trainer" title="Workout builder">
      <Async state={base}>{(d) => (<>
        <Panel title="1. Client and plan">
          <div className="fgrid">
            <label>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="">Choose…</option>{d.asg.map((a) => <option key={a.client?.id} value={a.client?.id}>{a.client?.full_name}{a.status !== 'active' ? ' (transferring)' : ''}</option>)}</select></label>
            <label>Workout name<input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></label>
            <label>Category<SelectAdd value={plan.category} onChange={(v) => setPlan({ ...plan, category: v })} options={d.cats.map((c) => [c.name, c.name])} onAdd={async (n) => n} addLabel="Add category…" /></label>
            <label>Difficulty<select value={plan.difficulty} onChange={(e) => setPlan({ ...plan, difficulty: e.target.value })}><option value="">Not set</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label>
            <label>Start date<input type="date" value={plan.start_date} onChange={(e) => setPlan({ ...plan, start_date: e.target.value })} /></label><label>End date<input type="date" value={plan.end_date} onChange={(e) => setPlan({ ...plan, end_date: e.target.value })} /></label>
            <div className="wide"><b>Training days</b> <span className="legend">(none selected = every day)</span><div className="row">{DAYS.map(([n, l]) => <label className="ck" key={n}><input type="checkbox" checked={plan.training_days.includes(n)} onChange={(e) => setPlan({ ...plan, training_days: e.target.checked ? [...plan.training_days, n].sort() : plan.training_days.filter((x) => x !== n) })} />{l}</label>)}</div></div>
            <label className="wide">Trainer notes<textarea rows="2" value={plan.notes} onChange={(e) => setPlan({ ...plan, notes: e.target.value })} /></label>
          </div>
          {locked && <div className="box">This client is transferring out of your care. Only their new trainer can assign workouts, after the handover.</div>}
        </Panel>
        <Panel title="2. Choose exercises" right={<div className="row"><select aria-label="Quick add exercise" value="" onChange={(e) => { const ex = d.ex.find((x) => x.id === e.target.value); if (ex) setPick({ exercise: ex, sets: 3, reps: 10, rest_sec: 60 }); }} style={{ width: 'auto' }}><option value="">＋ Quick add exercise…</option>{d.cats.map((c) => <optgroup key={c.id} label={c.name}>{d.ex.filter((x) => x.category_id === c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}{d.ex.some((x) => !x.category_id) && <optgroup label="Other">{d.ex.filter((x) => !x.category_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}</select><input placeholder="Search name or muscle…" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} style={{ width: 200 }} aria-label="Search exercises" /><select value={filter.cat} onChange={(e) => setFilter({ ...filter, cat: e.target.value })} style={{ width: 'auto' }} aria-label="Category"><option value="">All categories</option>{d.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}>
          {!d.ex.length ? <div className="mut empty">The exercise library is empty. Ask an admin to add exercises.</div> : (
            <div className="fgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))' }}>{list.map((e) => (
              <button key={e.id} className="excard" onClick={() => setPick({ exercise: e, sets: 3, reps: 10, rest_sec: 60 })}>
                {e.img ? <img className="thumb" src={e.img} alt={e.name} loading="lazy" /> : <div className="thumb" />}<span><b>{e.name}</b><br /><small className="mut">{e.muscle_group || ''} {e.difficulty ? '· ' + e.difficulty : ''}</small></span></button>))}</div>)}
        </Panel>
        <Panel title={`3. Plan contents (${items.length})`} right={<button className="btn p" disabled={busy || locked} onClick={save}>{busy ? 'Saving…' : 'Assign workout'}</button>}>
          <Table rowKey="k" rows={items.map((i, n) => ({ ...i, k: n }))} empty="Pick exercises above to add them with their sets and reps." cols={[{ label: 'Exercise', render: (i) => i.exercise.name }, { label: 'Sets × reps', render: (i) => `${i.sets || '-'} × ${i.reps || '-'}` }, { label: 'Weight', render: (i) => (i.weight_kg ? i.weight_kg + ' kg' : '—') }, { label: 'Duration', render: (i) => (i.duration_sec ? i.duration_sec + ' s' : '—') }, { label: 'Rest', render: (i) => (i.rest_sec ? i.rest_sec + ' s' : '—') }, { label: 'Rounds', render: (i) => i.rounds || '—' }, { label: '', render: (i) => <button className="btn danger sm" onClick={() => setItems(items.filter((_, n) => n !== i.k))}>Remove</button> }]} />
        </Panel>
        {client && <Panel title="Existing plans for this client"><Async state={existing} empty="No plans yet.">{(rows) => <Table rows={rows} cols={[{ label: 'Plan', key: 'name' }, { label: 'Period', render: (p) => `${fmtD(p.start_date)} – ${p.end_date ? fmtD(p.end_date) : 'open'}` }, { label: 'Status', render: (p) => <Badge tone={p.status === 'active' ? 'ok' : ''}>{p.status}</Badge> }, { label: '', render: (p) => p.status === 'active' && <button className="btn sm" onClick={() => archive(p)}>Archive</button> }]} />}</Async></Panel>}
        <Modal open={!!pick} onClose={() => setPick(null)} title={pick?.exercise.name}>{pick && (<form onSubmit={(e) => { e.preventDefault(); setItems([...items, pick]); setPick(null); }}>
          {pick.exercise.img && <img className="thumb" style={{ width: '100%', height: 200 }} src={pick.exercise.img} alt={pick.exercise.name} />}<p className="mut">{pick.exercise.instructions}</p>
          <div className="fgrid">{[['sets', 'Sets'], ['reps', 'Repetitions'], ['weight_kg', 'Weight (kg)'], ['duration_sec', 'Duration (s)'], ['rest_sec', 'Rest (s)'], ['rounds', 'Rounds']].map(([k, l]) => <label key={k}>{l}<input type="number" min="0" step="any" value={pick[k] ?? ''} onChange={(e) => setPick({ ...pick, [k]: e.target.value === '' ? '' : Number(e.target.value) })} /></label>)}
            <label className="wide">Instructions for this client<textarea rows="2" value={pick.instructions || ''} onChange={(e) => setPick({ ...pick, instructions: e.target.value })} /></label></div><button className="btn p">Add to plan</button></form>)}</Modal></>)}</Async>
    </Page>
  );
}
