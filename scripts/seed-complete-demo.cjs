const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

async function seed() {
  const client = new Client(dbConfig);
  await client.connect();
  console.log('Connected to database for comprehensive demo seed...');

  const trainerId = '00000000-0000-0000-0000-000000000002'; // Demo Trainer
  const clientId = '00000000-0000-0000-0000-000000000003';  // Demo Client
  const adminId = '00000000-0000-0000-0000-000000000001';   // Demo Admin

  // 1. Ensure Trainer Assignment is Active
  await client.query(`
    insert into public.trainer_assignments(client_id, trainer_id, status, started_at)
    values ($1, $2, 'active', now() - interval '30 days')
    on conflict do nothing;
  `, [clientId, trainerId]);

  // 2. Client Profile & Medical Info
  const elitePlanRes = await client.query(`select id from public.membership_plans where name = 'Elite' limit 1`);
  const elitePlanId = elitePlanRes.rows[0]?.id;

  await client.query(`
    update public.client_profiles
    set age = 26,
        fitness_goal = 'Muscle Hypertrophy & Core Strength',
        experience_level = 'intermediate',
        preferred_plan_id = $1
    where id = $2;
  `, [elitePlanId, clientId]);

  await client.query(`
    insert into public.client_medical(client_id, injury_info, consent_trainer_access)
    values ($1, 'Minor left shoulder strain (rehabilitated; cleared for progressive loading)', true)
    on conflict (client_id) do update
    set injury_info = excluded.injury_info, consent_trainer_access = true;
  `, [clientId]);

  // 3. Client Membership
  if (elitePlanId) {
    await client.query(`delete from public.client_memberships where client_id = $1;`, [clientId]);
    await client.query(`
      insert into public.client_memberships(client_id, plan_id, starts_on, ends_on, status)
      values ($1, $2, (current_date - interval '30 days')::date, (current_date + interval '60 days')::date, 'active');
    `, [clientId, elitePlanId]);
  }

  // 4. Exercises Library
  const strengthCatRes = await client.query(`select id from public.exercise_categories where name = 'Strength' limit 1`);
  const funcCatRes = await client.query(`select id from public.exercise_categories where name = 'Functional' limit 1`);
  const strengthCat = strengthCatRes.rows[0]?.id;
  const funcCat = funcCatRes.rows[0]?.id;

  const exercises = [
    { name: 'Barbell Back Squat', cat: strengthCat, muscle: 'Quadriceps, Glutes', diff: 'intermediate', equip: 'Barbell, Squat Rack', instr: 'Chest up, break at hips and knees simultaneously, descend below parallel, drive up through midfoot.' },
    { name: 'Flat Barbell Bench Press', cat: strengthCat, muscle: 'Pectorals, Triceps', diff: 'intermediate', equip: 'Barbell, Bench', instr: 'Retract scapulae, touch sternum with control, press up in a slight J-curve.' },
    { name: 'Romanian Deadlift', cat: strengthCat, muscle: 'Hamstrings, Glutes', diff: 'intermediate', equip: 'Barbell', instr: 'Hinge at the hips with soft knees, feel stretch in hamstrings, drive hips forward to lockout.' },
    { name: 'Seated Lat Pulldown', cat: strengthCat, muscle: 'Latissimus Dorsi', diff: 'beginner', equip: 'Cable Machine', instr: 'Slight lean back, pull bar to upper chest pulling elbows down and back.' },
    { name: 'Seated Dumbbell Shoulder Press', cat: strengthCat, muscle: 'Anterior Deltoids, Triceps', diff: 'intermediate', equip: 'Dumbbells, Adjustable Bench', instr: 'Press dumbbells overhead without clashing at top, lower under control to ear level.' },
    { name: 'Barbell Bent-Over Row', cat: strengthCat, muscle: 'Upper Back, Lats', diff: 'intermediate', equip: 'Barbell', instr: 'Hinge forward 45 degrees, pull barbell towards belly button, squeeze shoulder blades.' },
    { name: 'Incline Dumbbell Curl', cat: strengthCat, muscle: 'Biceps', diff: 'beginner', equip: 'Dumbbells, Incline Bench', instr: 'Full elbow extension at bottom, supinate wrist at peak contraction.' },
    { name: 'Tricep Rope Pushdown', cat: strengthCat, muscle: 'Triceps', diff: 'beginner', equip: 'Cable Machine', instr: 'Keep elbows pinned to sides, spread rope at bottom of the movement.' },
    { name: 'Leg Press', cat: strengthCat, muscle: 'Quadriceps, Glutes', diff: 'beginner', equip: 'Leg Press Machine', instr: 'Foot placement shoulder-width, lower sled with control, do not lock knees at top.' },
    { name: 'Hanging Knee Raise', cat: funcCat, muscle: 'Abdominals, Hip Flexors', diff: 'intermediate', equip: 'Pull-up Bar', instr: 'Hang from bar, brace core, curl knees up towards chest without swinging.' }
  ];

  const exIds = {};
  for (const ex of exercises) {
    const r = await client.query(`
      insert into public.exercises(name, category_id, muscle_group, difficulty, equipment, instructions, is_active)
      values ($1, $2, $3, $4, $5, $6, true)
      on conflict do nothing
      returning id;
    `, [ex.name, ex.cat, ex.muscle, ex.diff, ex.equip, ex.instr]);

    if (r.rows[0]) {
      exIds[ex.name] = r.rows[0].id;
    } else {
      const q = await client.query(`select id from public.exercises where name = $1`, [ex.name]);
      exIds[ex.name] = q.rows[0]?.id;
    }
  }

  // 5. Workout Plan
  await client.query(`delete from public.workout_plans where client_id = $1;`, [clientId]);
  const planRes = await client.query(`
    insert into public.workout_plans(client_id, trainer_id, name, category, difficulty, start_date, end_date, training_days, notes, status)
    values (
      $1, $2,
      '4-Day Strength & Hypertrophy Split',
      'Strength',
      'intermediate',
      (current_date - interval '30 days')::date,
      (current_date + interval '60 days')::date,
      '{1,2,4,5}'::int[],
      'Focus on progressive overload: increase weight by 2.5kg when all prescribed reps are met. Maintain 1-2 RIR.',
      'active'
    )
    returning id;
  `, [clientId, trainerId]);
  const planId = planRes.rows[0].id;

  const planExercises = [
    { name: 'Barbell Back Squat', pos: 1, sets: 4, reps: 8, wt: 90, rest: 120, instr: 'Warmup with empty bar, then 60kg, 80kg before working sets.' },
    { name: 'Flat Barbell Bench Press', pos: 2, sets: 4, reps: 8, wt: 75, rest: 90, instr: 'Control the descent (2 sec eccentric), pause briefly on chest.' },
    { name: 'Romanian Deadlift', pos: 3, sets: 3, reps: 10, wt: 80, rest: 90, instr: 'Maintain neutral spine throughout. Focus on hamstring tension.' },
    { name: 'Seated Lat Pulldown', pos: 4, sets: 4, reps: 10, wt: 60, rest: 75, instr: 'Squeeze lats at bottom for 1 sec.' },
    { name: 'Seated Dumbbell Shoulder Press', pos: 5, sets: 3, reps: 10, wt: 22.5, rest: 60, instr: 'Smooth cadence, keep core braced.' },
    { name: 'Barbell Bent-Over Row', pos: 6, sets: 3, reps: 10, wt: 65, rest: 75, instr: 'Pull to navel, minimize torso swing.' }
  ];

  const planExMap = {};
  for (const pe of planExercises) {
    const exId = exIds[pe.name];
    if (!exId) continue;
    const r = await client.query(`
      insert into public.workout_plan_exercises(plan_id, exercise_id, position, sets, reps, weight_kg, rest_sec, instructions)
      values ($1, $2, $3, $4, $5, $6, $7, $8)
      returning id;
    `, [planId, exId, pe.pos, pe.sets, pe.reps, pe.wt, pe.rest, pe.instr]);
    planExMap[pe.name] = r.rows[0].id;
  }

  // 6. Workout Completions & Sessions (History across 30 days)
  await client.query(`delete from public.workout_completions where client_id = $1;`, [clientId]);
  await client.query(`delete from public.workout_sessions where client_id = $1;`, [clientId]);

  for (let d = 28; d >= 0; d--) {
    const dowRes = await client.query(`select extract(isodow from (current_date - interval '${d} days')) as dow, (current_date - interval '${d} days')::date as gdate`);
    const dow = Number(dowRes.rows[0].dow);
    const gdate = dowRes.rows[0].gdate;

    // Training on Mon(1), Tue(2), Thu(4), Fri(5)
    if ([1, 2, 4, 5].includes(dow)) {
      // Create completed workout session
      await client.query(`
        insert into public.workout_sessions(client_id, plan_id, started_at, finished_at)
        values (
          $1, $2,
          (current_date - interval '${d} days' + interval '6 hours 45 minutes')::timestamptz,
          (current_date - interval '${d} days' + interval '7 hours 50 minutes')::timestamptz
        );
      `, [clientId, planId]);

      // Complete exercises
      for (const pe of planExercises) {
        const peId = planExMap[pe.name];
        if (!peId) continue;
        const wtProgression = pe.wt - Math.floor(d / 7) * 2.5;
        await client.query(`
          insert into public.workout_completions(plan_exercise_id, client_id, completed_on, sets_done, reps_done, weight_done_kg, completed, feedback)
          values ($1, $2, $3, $4, $5, $6, true, $7)
          on conflict do nothing;
        `, [peId, clientId, gdate, pe.sets, pe.reps, wtProgression, d === 0 ? 'Felt strong, full target reps achieved' : 'Smooth execution']);
      }
    }
  }

  // 7. Attendance Records (Past 30 days)
  await client.query(`delete from public.attendance_records where client_id = $1;`, [clientId]);
  for (let d = 29; d >= 1; d--) {
    const dowRes = await client.query(`select extract(isodow from (current_date - interval '${d} days')) as dow, (current_date - interval '${d} days')::date as gdate`);
    const dow = Number(dowRes.rows[0].dow);
    const gdate = dowRes.rows[0].gdate;

    // Client attends 5 days/week (Mon, Tue, Wed, Thu, Fri)
    if ([1, 2, 3, 4, 5].includes(dow)) {
      await client.query(`
        insert into public.attendance_records(client_id, trainer_id, gym_date, check_in_at, check_out_at, missed)
        values (
          $1, $2, $3,
          (current_date - interval '${d} days' + interval '6 hours 30 minutes')::timestamptz,
          (current_date - interval '${d} days' + interval '7 hours 45 minutes')::timestamptz,
          false
        );
      `, [clientId, trainerId, gdate]);
    }
  }
  // Today's attendance: Active session (Inside gym now)
  await client.query(`
    insert into public.attendance_records(client_id, trainer_id, gym_date, check_in_at, check_out_at, missed)
    values (
      $1, $2, current_date,
      (current_date + interval '6 hours 40 minutes')::timestamptz,
      null,
      false
    );
  `, [clientId, trainerId]);

  // 8. Weight Logs & Body Measurements Progression
  await client.query(`delete from public.weight_logs where client_id = $1;`, [clientId]);
  await client.query(`delete from public.body_measurements where client_id = $1;`, [clientId]);

  const weightEntries = [
    { daysAgo: 28, weight: 78.4, bf: 17.0, waist: 85.0, chest: 100.0, arms: 35.5, thighs: 57.5 },
    { daysAgo: 21, weight: 77.8, bf: 16.5, waist: 84.0, chest: 100.5, arms: 36.0, thighs: 58.0 },
    { daysAgo: 14, weight: 77.2, bf: 16.0, waist: 83.0, chest: 101.2, arms: 36.5, thighs: 58.5 },
    { daysAgo: 7, weight: 76.6, bf: 15.4, waist: 82.0, chest: 101.8, arms: 37.0, thighs: 59.0 },
    { daysAgo: 0, weight: 76.1, bf: 14.9, waist: 81.2, chest: 102.5, arms: 37.4, thighs: 59.5 },
  ];

  for (const w of weightEntries) {
    await client.query(`
      insert into public.weight_logs(client_id, logged_on, weight_kg, height_cm, body_fat_pct)
      values ($1, (current_date - interval '${w.daysAgo} days')::date, $2, 178.0, $3)
      on conflict (client_id, logged_on) do update set weight_kg = excluded.weight_kg;
    `, [clientId, w.weight, w.bf]);

    await client.query(`
      insert into public.body_measurements(client_id, logged_on, waist_cm, chest_cm, arms_cm, thighs_cm)
      values ($1, (current_date - interval '${w.daysAgo} days')::date, $2, $3, $4, $5)
      on conflict (client_id, logged_on) do update set waist_cm = excluded.waist_cm;
    `, [clientId, w.waist, w.chest, w.arms, w.thighs]);
  }

  // 9. Water Targets & Daily Logs
  await client.query(`delete from public.water_targets where client_id = $1;`, [clientId]);
  await client.query(`
    insert into public.water_targets(client_id, target_ml, step_goal, sleep_target_min)
    values ($1, 3200, 10000, 480);
  `, [clientId]);

  await client.query(`delete from public.water_logs where client_id = $1;`, [clientId]);
  for (let d = 29; d >= 0; d--) {
    const amounts = [750, 750, 500, 800, 400];
    for (let i = 0; i < amounts.length; i++) {
      const hr = 8 + i * 3;
      await client.query(`
        insert into public.water_logs(client_id, logged_at, amount_ml)
        values (
          $1,
          (current_date - interval '${d} days' + interval '${hr} hours')::timestamptz,
          $2
        );
      `, [clientId, amounts[i]]);
    }
  }

  // 10. Sleep Logs (30 days)
  await client.query(`delete from public.sleep_logs where client_id = $1;`, [clientId]);
  for (let d = 29; d >= 0; d--) {
    const durationMin = 450 + ((d * 7) % 40); // 7.5 to 8.1 hours
    await client.query(`
      insert into public.sleep_logs(client_id, sleep_date, bedtime, wake_time, duration_min)
      values (
        $1,
        (current_date - interval '${d} days')::date,
        (current_date - interval '${d + 1} days' + interval '23 hours')::timestamptz,
        (current_date - interval '${d} days' + interval '6 hours 45 minutes')::timestamptz,
        $2
      )
      on conflict (client_id, sleep_date) do update set duration_min = excluded.duration_min;
    `, [clientId, durationMin]);
  }

  // 11. Step Logs (30 days)
  await client.query(`delete from public.step_logs where client_id = $1;`, [clientId]);
  for (let d = 29; d >= 0; d--) {
    const steps = 9500 + ((d * 243) % 2500); // 9,500 to 12,000 steps
    await client.query(`
      insert into public.step_logs(client_id, logged_on, steps, source)
      values ($1, (current_date - interval '${d} days')::date, $2, 'tracker')
      on conflict (client_id, logged_on) do update set steps = excluded.steps;
    `, [clientId, steps]);
  }

  // 12. Nutrition Database & Meal Plan
  const foods = [
    { name: 'Rolled Oats', kcal: 389, p: 16.9, c: 66.3, f: 6.9, fib: 10.6, serv: 40 },
    { name: 'Whole Egg (Large)', kcal: 143, p: 12.6, c: 0.7, f: 9.5, fib: 0.0, serv: 50 },
    { name: 'Grilled Chicken Breast', kcal: 165, p: 31.0, c: 0.0, f: 3.6, fib: 0.0, serv: 150 },
    { name: 'Steamed Brown Rice', kcal: 123, p: 2.7, c: 25.6, f: 1.0, fib: 1.6, serv: 150 },
    { name: 'Whey Protein Isolate', kcal: 375, p: 85.0, c: 3.0, f: 1.5, fib: 0.0, serv: 30 },
    { name: 'Greek Yogurt (0% Fat)', kcal: 59, p: 10.3, c: 3.6, f: 0.4, fib: 0.0, serv: 150 },
    { name: 'Natural Peanut Butter', kcal: 588, p: 25.0, c: 20.0, f: 50.0, fib: 6.0, serv: 32 },
    { name: 'Banana', kcal: 89, p: 1.1, c: 22.8, f: 0.3, fib: 2.6, serv: 120 }
  ];

  const foodMap = {};
  for (const f of foods) {
    await client.query(`
      update public.food_items 
      set kcal_per_100g = $1, protein_g = $2, carbs_g = $3, fat_g = $4, fibre_g = $5, grams_per_serving = $6, is_verified = true
      where name = $7;
    `, [f.kcal, f.p, f.c, f.f, f.fib, f.serv, f.name]);

    let q = await client.query(`select id from public.food_items where name = $1`, [f.name]);
    if (!q.rows[0]) {
      const r = await client.query(`
        insert into public.food_items(name, kcal_per_100g, protein_g, carbs_g, fat_g, fibre_g, grams_per_serving, created_by, is_verified)
        values ($1, $2, $3, $4, $5, $6, $7, $8, true)
        returning id;
      `, [f.name, f.kcal, f.p, f.c, f.f, f.fib, f.serv, trainerId]);
      foodMap[f.name] = r.rows[0].id;
    } else {
      foodMap[f.name] = q.rows[0].id;
    }
  }

  await client.query(`delete from public.meal_plans where client_id = $1;`, [clientId]);
  const mpRes = await client.query(`
    insert into public.meal_plans(client_id, trainer_id, name, valid_from, notes)
    values ($1, $2, 'Hypertrophy High-Protein Meal Plan (2,450 kcal)', (current_date - interval '30 days')::date, 'Balanced clean macros: 170g Protein, 265g Carbs, 65g Healthy Fats.')
    returning id;
  `, [clientId, trainerId]);
  const mealPlanId = mpRes.rows[0].id;

  const mealItems = [
    { meal: 'breakfast', food: 'Rolled Oats', qty: 80, unit: 'g', g: 80 },
    { meal: 'breakfast', food: 'Whole Egg (Large)', qty: 3, unit: 'serving', g: 150 },
    { meal: 'breakfast', food: 'Banana', qty: 1, unit: 'serving', g: 120 },
    { meal: 'lunch', food: 'Grilled Chicken Breast', qty: 180, unit: 'g', g: 180 },
    { meal: 'lunch', food: 'Steamed Brown Rice', qty: 200, unit: 'g', g: 200 },
    { meal: 'evening_snack', food: 'Whey Protein Isolate', qty: 35, unit: 'g', g: 35 },
    { meal: 'evening_snack', food: 'Natural Peanut Butter', qty: 25, unit: 'g', g: 25 },
    { meal: 'dinner', food: 'Grilled Chicken Breast', qty: 150, unit: 'g', g: 150 },
    { meal: 'dinner', food: 'Greek Yogurt (0% Fat)', qty: 180, unit: 'g', g: 180 }
  ];

  await client.query(`delete from public.meal_logs where client_id = $1;`, [clientId]);
  for (const m of mealItems) {
    const fId = foodMap[m.food];
    if (!fId) continue;
    const miRes = await client.query(`
      insert into public.meal_plan_items(meal_plan_id, meal_type, food_id, serving_qty, serving_unit, quantity_g)
      values ($1, $2, $3, $4, $5, $6)
      returning id;
    `, [mealPlanId, m.meal, fId, m.qty, m.unit, m.g]);

    // Log adherence for today
    await client.query(`
      insert into public.meal_logs(client_id, meal_plan_item_id, logged_on, completed)
      values ($1, $2, current_date, true)
      on conflict do nothing;
    `, [clientId, miRes.rows[0].id]);
  }

  // 13. Training Sessions (Scheduled & Completed)
  await client.query(`delete from public.training_sessions where client_id = $1;`, [clientId]);
  await client.query(`
    insert into public.training_sessions(client_id, trainer_id, starts_at, ends_at, status)
    values
      ($1, $2, (current_date - interval '14 days' + interval '7 hours')::timestamptz, (current_date - interval '14 days' + interval '8 hours')::timestamptz, 'completed'),
      ($1, $2, (current_date - interval '7 days' + interval '7 hours')::timestamptz, (current_date - interval '7 days' + interval '8 hours')::timestamptz, 'completed'),
      ($1, $2, (current_date + interval '1 day' + interval '7 hours')::timestamptz, (current_date + interval '1 day' + interval '8 hours')::timestamptz, 'scheduled');
  `, [clientId, trainerId]);

  // 14. Trainer Notes
  await client.query(`delete from public.trainer_notes where client_id = $1;`, [clientId]);
  await client.query(`
    insert into public.trainer_notes(client_id, trainer_id, kind, note, is_private)
    values
      ($1, $2, 'observation', 'Back squat depth is consistently below parallel now with good bracing. Knee valgus is eliminated.', true),
      ($1, $2, 'performance', 'Bench press 4x8 @ 75kg locked in smoothly. Advised to progress to 77.5kg on the first two sets next session.', false),
      ($1, $2, 'feedback', 'Great consistency with nutrition and water intake. Body composition changes are clearly showing in waist measurements (-3.8cm).', false);
  `, [clientId, trainerId]);

  // 15. Daily Reports (Generate for the past 30 days)
  for (let d = 29; d >= 0; d--) {
    await client.query(`
      select public.generate_daily_report($1, (current_date - interval '${d} days')::date);
    `, [clientId]).catch(() => { });
  }

  console.log('Complete demo data successfully seeded!');
  await client.end();
}

seed().catch(err => {
  console.error('Seed error:', err);
  process.exit(1);
});
