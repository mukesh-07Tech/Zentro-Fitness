const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

async function run() {
  const client = new Client(dbConfig);
  await client.connect();
  const cId = '00000000-0000-0000-0000-000000000003';
  
  const att = await client.query('select count(*) from public.attendance_records where client_id = $1', [cId]);
  const wp = await client.query('select count(*) from public.workout_plans where client_id = $1', [cId]);
  const wc = await client.query('select count(*) from public.workout_completions where client_id = $1', [cId]);
  const bm = await client.query('select count(*) from public.body_measurements where client_id = $1', [cId]);
  const wl = await client.query('select count(*) from public.weight_logs where client_id = $1', [cId]);
  const wt = await client.query('select count(*) from public.water_logs where client_id = $1', [cId]);
  const sl = await client.query('select count(*) from public.sleep_logs where client_id = $1', [cId]);
  const mp = await client.query('select count(*) from public.meal_plans where client_id = $1', [cId]);
  const cm = await client.query('select count(*) from public.client_memberships where client_id = $1', [cId]);
  const ex = await client.query('select count(*) from public.exercises');

  console.log({
    attendance: att.rows[0].count,
    workout_plans: wp.rows[0].count,
    workout_completions: wc.rows[0].count,
    body_measurements: bm.rows[0].count,
    weight_logs: wl.rows[0].count,
    water_logs: wt.rows[0].count,
    sleep_logs: sl.rows[0].count,
    meal_plans: mp.rows[0].count,
    memberships: cm.rows[0].count,
    exercises_total: ex.rows[0].count,
  });

  await client.end();
}
run();

