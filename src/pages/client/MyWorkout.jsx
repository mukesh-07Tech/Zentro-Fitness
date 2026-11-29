import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Page, Panel, Progress, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import { fmtD, signedMap, todayStr } from '../../lib/util';

function ExerciseCard({ ex, done, onSave }) {
  const [f, setF] = useState({ sets_done: done?.sets_done ?? ex.sets ?? '', reps_done: done?.reps_done ?? ex.reps ?? '', weight_done_kg: done?.weight_done_kg ?? ex.weight_kg ?? '', feedback: done?.feedback ?? '' });
  const e = ex.exercise; const set = (k) => (ev) => setF({ ...f, [k]: ev.target.value });
  return (
    <div className="card"><div className="b">
      <div className="row" style={{ justifyContent: 'space-between' }}><h3>{e?.name}</h3>{done?.completed && <Badge tone="ok">done</Badge>}</div>
      {ex.img && <img className="thumb" style={{ width: '100%', height: 190 }} src={ex.img} alt={e?.name} loading="lazy" />}
      {ex.vid && <video className="thumb" src={ex.vid} controls preload="none" />}
      <p className="mut">{ex.instructions || e?.instructions}</p>
      <p><b>Prescribed:</b> {ex.sets ?? '-'} sets × {ex.reps ?? '-'} reps{ex.weight_kg ? ` @ ${ex.weight_kg} kg` : ''}{ex.duration_sec ? ` · ${ex.duration_sec}s` : ''}{ex.rest_sec ? ` · rest ${ex.rest_sec}s` : ''}{ex.rounds ? ` · ${ex.rounds} rounds` : ''}</p>
      <div className="fgrid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}><label>Sets done<input type="number" min="0" value={f.sets_done} onChange={set('sets_done')} /></label><label>Reps<input type="number" min="0" value={f.reps_done} onChange={set('reps_done')} /></label><label>Weight kg<input type="number" min="0" step="any" value={f.weight_done_kg} onChange={set('weight_done_kg')} /></label></div>
      <input placeholder="Feedback (optional)" value={f.feedback} onChange={set('feedback')} aria-label="Feedback" />
      <button className="btn p sm" onClick={() => onSave(ex, f)}>{done?.completed ? 'Update' : 'Mark completed'}</button>
    </div></div>
  );
}

export default function MyWorkout() {
  const { user } = useAuth(); const toast = useToast(); const [sel, setSel] = useState('');
  const st = useAsync(async () => {
    const t = todayStr();
    const plans = await q(supabase.from('workout_plans').select('*,workout_plan_exercises(*,exercise:exercises(*))').eq('client_id', user.id).eq('status', 'active').lte('start_date', t).order('start_date', { ascending: false }));
    const exs = plans.flatMap((p) => p.workout_plan_exercises);
    const [done, sess, imgs, vids] = await Promise.all([
      q(supabase.from('workout_completions').select('*').eq('client_id', user.id).eq('completed_on', t)), q(supabase.from('workout_sessions').select('*').eq('client_id', user.id).is('finished_at', null).order('started_at', { ascending: false }).limit(1)),
      signedMap('exercise-media', exs.map((e) => e.exercise?.image_path)), signedMap('exercise-media', exs.map((e) => e.exercise?.video_path)),
    ]);
    plans.forEach((p) => p.workout_plan_exercises.sort((a, b) => a.position - b.position).forEach((e) => { e.img = imgs[e.exercise?.image_path]; e.vid = vids[e.exercise?.video_path]; }));
    return { plans, done: Object.fromEntries(done.map((d) => [d.plan_exercise_id, d])), open: sess[0] };
  }, [user.id]);
  const save = async (ex, f) => {
    try {
      await q(supabase.from('workout_completions').upsert({ plan_exercise_id: ex.id, client_id: user.id, completed_on: todayStr(), sets_done: f.sets_done === '' ? null : Number(f.sets_done), reps_done: f.reps_done === '' ? null : Number(f.reps_done), weight_done_kg: f.weight_done_kg === '' ? null : Number(f.weight_done_kg), completed: true, feedback: f.feedback || null }, { onConflict: 'plan_exercise_id,client_id,completed_on' }));
      toast('Saved. Your trainer can see this.'); st.reload();
    } catch (e) { toast(niceError(e)); }
  };
  const start = async (p) => { try { await q(supabase.from('workout_sessions').insert({ client_id: user.id, plan_id: p.id })); toast('Workout started'); st.reload(); } catch (e) { toast(niceError(e)); } };
  const finish = async (s) => { try { await q(supabase.from('workout_sessions').update({ finished_at: new Date().toISOString() }).eq('id', s.id)); toast('Workout finished. Well done!'); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Client" title="My workout">
      <Async state={st} empty="Your trainer has not assigned a workout yet.">{(d) => {
        if (!d.plans.length) return <div className="mut empty">Your trainer has not assigned a workout yet.</div>;
        const plan = d.plans.find((p) => p.id === sel) || d.plans[0]; const total = plan.workout_plan_exercises.length; const n = plan.workout_plan_exercises.filter((e) => d.done[e.id]?.completed).length;
        return (<>
          {d.plans.length > 1 && <Tabs tabs={d.plans.map((p) => [p.id, p.name])} value={plan.id} onChange={setSel} />}
          <Panel title={plan.name} right={d.open?.plan_id === plan.id ? <button className="btn p sm" onClick={() => finish(d.open)}>Finish workout</button> : <button className="btn p sm" disabled={!!d.open} onClick={() => start(plan)}>Start workout</button>}>
            <p className="mut">{fmtD(plan.start_date)} – {plan.end_date ? fmtD(plan.end_date) : 'open'} {plan.notes && `· ${plan.notes}`}</p><Progress value={n} max={total} /><p className="legend">{n} of {total} exercises completed today</p></Panel>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>{plan.workout_plan_exercises.map((e) => <ExerciseCard key={e.id} ex={e} done={d.done[e.id]} onSave={save} />)}</div></>);
      }}</Async>
    </Page>
  );
}
