import { supabase, q } from './supabase';
import { byDay, todayStr, ymd } from './util';

export function eachDay(from, to) {
  const out = []; const d = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
  while (d <= end && out.length < 400) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

// All series come straight from stored records. Nothing is generated or estimated.
export async function loadProgress(clientId, from, to) {
  const fromTs = from + 'T00:00:00+05:30'; const toTs = to + 'T23:59:59+05:30';
  const [weights, steps, water, sleep, att, comp, meals, target, measures, plans] = await Promise.all([
    q(supabase.from('weight_logs').select('logged_on,weight_kg,height_cm,body_fat_pct').eq('client_id', clientId).gte('logged_on', from).lte('logged_on', to).order('logged_on')),
    q(supabase.from('step_logs').select('logged_on,steps').eq('client_id', clientId).gte('logged_on', from).lte('logged_on', to).order('logged_on')),
    q(supabase.from('water_logs').select('logged_at,amount_ml').eq('client_id', clientId).gte('logged_at', fromTs).lte('logged_at', toTs)),
    q(supabase.from('sleep_logs').select('sleep_date,duration_min').eq('client_id', clientId).gte('sleep_date', from).lte('sleep_date', to).order('sleep_date')),
    q(supabase.from('attendance_records').select('gym_date,check_in_at,check_out_at').eq('client_id', clientId).gte('gym_date', from).lte('gym_date', to).order('gym_date')),
    q(supabase.from('workout_completions').select('completed_on,completed').eq('client_id', clientId).gte('completed_on', from).lte('completed_on', to)),
    q(supabase.from('meal_logs').select('meal_plan_item_id,logged_on').eq('client_id', clientId).eq('completed', true).gte('logged_on', from).lte('logged_on', to)),
    q(supabase.from('water_targets').select('target_ml,sleep_target_min,step_goal').eq('client_id', clientId).maybeSingle()),
    q(supabase.from('body_measurements').select('logged_on,waist_cm,chest_cm,arms_cm,thighs_cm').eq('client_id', clientId).gte('logged_on', from).lte('logged_on', to).order('logged_on')),
    q(supabase.from('meal_plans').select('id,name').eq('client_id', clientId).lte('valid_from', to).order('valid_from', { ascending: false }).limit(1)),
  ]);

  let height = weights.find((w) => w.height_cm)?.height_cm || null;
  const weight = weights.map((w) => ({ date: w.logged_on, weight: Number(w.weight_kg) }));
  const bmi = weights.map((w) => { height = w.height_cm || height; return height ? { date: w.logged_on, bmi: Math.round((w.weight_kg / ((height / 100) ** 2)) * 10) / 10 } : null; }).filter(Boolean);

  const waterByDay = byDay(water.map((w) => ({ d: ymd(new Date(w.logged_at)), ml: w.amount_ml })), 'd', (r) => r.ml)
    .map((r) => ({ date: r.date, consumed: r.value, target: target?.target_ml ?? null }));

  let consumed = []; let assigned = null;
  if (meals.length) {
    const ids = [...new Set(meals.map((m) => m.meal_plan_item_id))];
    const nut = await q(supabase.from('meal_plan_item_nutrition').select('item_id,kcal,protein_g').in('item_id', ids));
    const nm = new Map(nut.map((n) => [n.item_id, n]));
    const per = new Map();
    meals.forEach((m) => { const n = nm.get(m.meal_plan_item_id); if (!n) return; const c = per.get(m.logged_on) || { kcal: 0, protein: 0 }; c.kcal += Number(n.kcal); c.protein += Number(n.protein_g); per.set(m.logged_on, c); });
    consumed = [...per.entries()].sort().map(([date, c]) => ({ date, kcal_consumed: Math.round(c.kcal), protein_consumed: Math.round(c.protein * 10) / 10 }));
  }
  if (plans[0]) {
    const t = await q(supabase.from('meal_plan_totals').select('kcal,protein_g').eq('meal_plan_id', plans[0].id).is('meal_type', null).maybeSingle());
    if (t) assigned = { kcal: Number(t.kcal), protein: Number(t.protein_g), plan: plans[0].name };
  }
  const nutrition = consumed.map((c) => ({ ...c, kcal_assigned: assigned?.kcal ?? null, protein_assigned: assigned?.protein ?? null }));

  const days = eachDay(from, to).length;
  const attendedDays = new Set(att.map((a) => a.gym_date)).size;
  return {
    weight, bmi, steps: steps.map((s) => ({ date: s.logged_on, steps: s.steps })), water: waterByDay,
    sleep: sleep.map((s) => ({ date: s.sleep_date, hours: Math.round((s.duration_min / 60) * 10) / 10 })),
    attendance: byDay(att, 'gym_date').map((r) => ({ date: r.date, sessions: r.value })),
    workouts: byDay(comp.filter((c) => c.completed), 'completed_on').map((r) => ({ date: r.date, exercises: r.value })),
    nutrition, assigned, target, measures: measures.map((m) => ({ date: m.logged_on, waist: m.waist_cm, chest: m.chest_cm, arms: m.arms_cm, thighs: m.thighs_cm })),
    summary: { attendedDays, days, attendancePct: days ? Math.round((attendedDays / days) * 100) : 0, missedCheckouts: att.filter((a) => !a.check_out_at && a.gym_date < todayStr()).length,
      firstWeight: weight[0]?.weight ?? null, lastWeight: weight.at(-1)?.weight ?? null, avgSteps: steps.length ? Math.round(steps.reduce((a, s) => a + s.steps, 0) / steps.length) : null,
      avgSleep: sleep.length ? Math.round((sleep.reduce((a, s) => a + s.duration_min, 0) / sleep.length / 60) * 10) / 10 : null, exercisesDone: comp.filter((c) => c.completed).length },
  };
}
