import { supabase, q } from './supabase';
import { loadProgress } from './progress';
import { downloadPdf } from './exports';
import { fmtDT, fmtD } from './util';

// Complete client record for a period: used for the trainer six-month report, admin client reports and handover prefill.
export async function loadRecord(clientId, from, to) {
  const [profile, cp, mem, prog, att, comp, notes, water, sleep, steps] = await Promise.all([
    q(supabase.from('profiles').select('full_name,phone').eq('id', clientId).maybeSingle()),
    q(supabase.from('client_profiles').select('age,fitness_goal,experience_level').eq('id', clientId).maybeSingle()),
    q(supabase.from('client_memberships').select('starts_on,ends_on,status,plan:membership_plans(name)').eq('client_id', clientId).order('ends_on', { ascending: false }).limit(1)),
    loadProgress(clientId, from, to),
    q(supabase.from('attendance_records').select('gym_date,check_in_at,check_out_at').eq('client_id', clientId).gte('gym_date', from).lte('gym_date', to).order('gym_date')),
    q(supabase.from('workout_completions').select('completed_on,sets_done,reps_done,weight_done_kg,completed,feedback,pe:workout_plan_exercises(exercise:exercises(name),plan:workout_plans(name))').eq('client_id', clientId).gte('completed_on', from).lte('completed_on', to).order('completed_on')),
    q(supabase.from('trainer_notes').select('created_at,kind,note').eq('client_id', clientId).gte('created_at', from + 'T00:00:00+05:30').order('created_at')),
    q(supabase.from('water_logs').select('logged_at,amount_ml').eq('client_id', clientId).gte('logged_at', from + 'T00:00:00+05:30')),
    q(supabase.from('sleep_logs').select('sleep_date,duration_min').eq('client_id', clientId).gte('sleep_date', from).lte('sleep_date', to)),
    q(supabase.from('step_logs').select('logged_on,steps').eq('client_id', clientId).gte('logged_on', from).lte('logged_on', to)),
  ]);
  return { profile, cp, membership: mem[0] || null, prog, att, comp, notes, water, sleep, steps, from, to };
}

export function recordSections(r) {
  return [
    { title: 'Summary', rows: [{ k: 'Attendance', v: `${r.prog.summary.attendancePct}% (${r.prog.summary.attendedDays} of ${r.prog.summary.days} days)` }, { k: 'Missed check-outs', v: r.prog.summary.missedCheckouts }, { k: 'Weight', v: r.prog.summary.firstWeight != null ? `${r.prog.summary.firstWeight} → ${r.prog.summary.lastWeight} kg` : 'No entries' }, { k: 'Average steps', v: r.prog.summary.avgSteps ?? 'No entries' }, { k: 'Average sleep', v: r.prog.summary.avgSleep != null ? r.prog.summary.avgSleep + ' h' : 'No entries' }, { k: 'Exercises completed', v: r.prog.summary.exercisesDone }], cols: [{ label: 'Metric', key: 'k' }, { label: 'Value', key: 'v' }] },
    { title: 'Attendance', rows: r.att, cols: [{ label: 'Date', key: 'gym_date' }, { label: 'Check-in', value: (x) => fmtDT(x.check_in_at) }, { label: 'Check-out', value: (x) => fmtDT(x.check_out_at) }] },
    { title: 'Workout history', rows: r.comp, cols: [{ label: 'Date', key: 'completed_on' }, { label: 'Plan', value: (x) => x.pe?.plan?.name }, { label: 'Exercise', value: (x) => x.pe?.exercise?.name }, { label: 'Sets', key: 'sets_done' }, { label: 'Reps', key: 'reps_done' }, { label: 'Weight kg', key: 'weight_done_kg' }, { label: 'Done', value: (x) => (x.completed ? 'Yes' : 'No') }] },
    { title: 'Weight history', rows: r.prog.weight, cols: [{ label: 'Date', key: 'date' }, { label: 'Weight kg', key: 'weight' }] },
    { title: 'Body measurements (cm)', rows: r.prog.measures, cols: [{ label: 'Date', key: 'date' }, { label: 'Waist', key: 'waist' }, { label: 'Chest', key: 'chest' }, { label: 'Arms', key: 'arms' }, { label: 'Thighs', key: 'thighs' }] },
    { title: 'Nutrition adherence (completed meals)', rows: r.prog.nutrition, cols: [{ label: 'Date', key: 'date' }, { label: 'kcal assigned (daily plan)', key: 'kcal_assigned' }, { label: 'kcal consumed', key: 'kcal_consumed' }, { label: 'Protein consumed g', key: 'protein_consumed' }] },
    { title: 'Water intake (ml per day)', rows: r.prog.water, cols: [{ label: 'Date', key: 'date' }, { label: 'Consumed', key: 'consumed' }, { label: 'Target', key: 'target' }] },
    { title: 'Sleep', rows: r.sleep, cols: [{ label: 'Date', key: 'sleep_date' }, { label: 'Hours', value: (x) => (x.duration_min / 60).toFixed(1) }] },
    { title: 'Steps', rows: r.steps, cols: [{ label: 'Date', key: 'logged_on' }, { label: 'Steps', key: 'steps' }] },
    { title: 'Trainer notes', rows: r.notes, cols: [{ label: 'When', value: (x) => fmtDT(x.created_at) }, { label: 'Type', key: 'kind' }, { label: 'Note', key: 'note' }] },
  ];
}
export async function downloadRecordPdf(clientId, from, to) {
  const r = await loadRecord(clientId, from, to);
  const sub = `${r.profile?.full_name || 'Client'} · ${fmtD(from)} to ${fmtD(to)} · Plan: ${r.membership?.plan?.name || 'none'} · Goal: ${r.cp?.fitness_goal || 'not set'}`;
  await downloadPdf(`forge-record-${(r.profile?.full_name || 'client').replace(/\s+/g, '-')}-${to}`, 'Client progress record', sub, recordSections(r));
}
