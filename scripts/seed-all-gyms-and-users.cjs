const { Client } = require('pg');
const { createClient } = require('@supabase/supabase-js');
const { dbConfig } = require('./_env.cjs');

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

const DEFAULT_PASSWORD = 'Password123!';

async function setupAuthUser(client, { id, email, fullName, gymId, role, requestedRole, specialization, fitnessGoal, age }) {
  console.log(`Setting up user: ${email} (role: ${role || 'platform_owner'}, gym: ${gymId || 'HQ'})...`);

  // 1. Clean up existing
  await client.query('delete from auth.users where id = $1::uuid or lower(email) = lower($2::text);', [id, email]);

  const rawMeta = {
    sub: id,
    email: email,
    full_name: fullName,
    email_verified: true,
    phone_verified: false,
    requested_role: requestedRole || (role === 'admin' ? 'client' : role)
  };
  if (role === 'platform_owner') {
    rawMeta.signup_kind = 'platform';
  }

  // 2. Insert into auth.users with bcrypt cost 10
  await client.query(`
    insert into auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      confirmation_token,
      recovery_token,
      email_change_token_new,
      email_change
    ) values (
      '00000000-0000-0000-0000-000000000000',
      $1::uuid,
      'authenticated',
      'authenticated',
      $2::text,
      extensions.crypt($3::text, extensions.gen_salt('bf', 10)),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      $4::jsonb,
      now(),
      now(),
      '',
      '',
      '',
      ''
    );
  `, [id, email, DEFAULT_PASSWORD, JSON.stringify(rawMeta)]);

  // 3. Insert into auth.identities
  await client.query(`
    insert into auth.identities (
      id,
      user_id,
      identity_data,
      provider,
      provider_id,
      last_sign_in_at,
      created_at,
      updated_at
    ) values (
      gen_random_uuid(),
      $1::uuid,
      $3::jsonb,
      'email',
      $2::text,
      now(),
      now(),
      now()
    );
  `, [id, email, JSON.stringify(rawMeta)]);

  // 4. Update profile
  await client.query(`
    update public.profiles
    set full_name = $2,
        email_verified = true,
        approval_status = 'approved',
        gym_id = $3::uuid
    where id = $1::uuid;
  `, [id, fullName, gymId]);

  // 5. Role assignments
  if (role === 'platform_owner') {
    await client.query(`
      insert into public.platform_users(user_id, role, is_active)
      values ($1::uuid, 'owner', true)
      on conflict (user_id) do update set role = 'owner', is_active = true, updated_at = now();
    `, [id]);
    await client.query(`
      insert into public.audit_logs(actor_id, action, entity, entity_id, details)
      values ($1::uuid, 'platform_owner_provisioned', 'platform_users', $1::uuid, jsonb_build_object('email', $2::text, 'via', 'seed'));
    `, [id, email]);
  } else {
    await client.query(`
      insert into public.user_roles (user_id, role, gym_id)
      values ($1::uuid, $2::public.app_role, $3::uuid)
      on conflict (user_id) do update set role = excluded.role, gym_id = excluded.gym_id;
    `, [id, role, gymId]);

    if (role === 'trainer') {
      await client.query(`
        insert into public.trainer_profiles (id, specialization, experience_years)
        values ($1::uuid, $2, 5)
        on conflict (id) do update set specialization = excluded.specialization;
      `, [id, specialization || 'Strength & Conditioning']);
    } else if (role === 'client') {
      await client.query(`
        insert into public.client_profiles (id, age, fitness_goal)
        values ($1::uuid, $2, $3)
        on conflict (id) do update set age = excluded.age, fitness_goal = excluded.fitness_goal;
      `, [id, age || 25, fitnessGoal || 'General Fitness & Muscle Tone']);
    }
  }
}

async function main() {
  const client = new Client(dbConfig);
  await client.connect();
  console.log('Connected to Postgres database.\n');

  // 1. Get primary gym (Tenant 1)
  const primaryGymRes = await client.query('select id, name, slug from public.gyms order by created_at asc limit 1');
  const primaryGym = primaryGymRes.rows[0];
  console.log(`Primary Gym: ${primaryGym.name} (${primaryGym.slug}) [ID: ${primaryGym.id}]`);

  // Ensure primary gym subscription is active Enterprise
  const entPlanRes = await client.query("select id from public.plans where key = 'enterprise'");
  const entPlanId = entPlanRes.rows[0].id;
  await client.query(`
    insert into public.subscriptions(gym_id, plan_id, status, billing_cycle, current_period_start, current_period_end)
    values ($1, $2, 'active', 'annual', now() - interval '30 days', now() + interval '335 days')
    on conflict (gym_id) do update set status = 'active', plan_id = $2, current_period_end = now() + interval '335 days';
  `, [primaryGym.id, entPlanId]);

  // 2. Create Gym 2: Iron Pulse Fitness (Growth Plan)
  console.log('\n--- Creating Gym 2: Iron Pulse Fitness ---');
  const growthPlanRes = await client.query("select id from public.plans where key = 'growth'");
  const growthPlanId = growthPlanRes.rows[0].id;
  let gym2 = (await client.query("select id, name, slug from public.gyms where slug = 'iron-pulse'")).rows[0];
  if (!gym2) {
    const g2Res = await client.query(`
      insert into public.gyms(name, slug, status, legal_name, owner_name, owner_email, city, state, country)
      values ('Iron Pulse Fitness', 'iron-pulse', 'active', 'Iron Pulse LLC', 'Vikram Patel', 'admin@ironpulse.test', 'Bangalore', 'Karnataka', 'India')
      returning id, name, slug;
    `);
    gym2 = g2Res.rows[0];
    await client.query("insert into public.exercise_categories(gym_id, name) values ($1, 'Strength'), ($1, 'Cardio'), ($1, 'Mobility'), ($1, 'Functional'), ($1, 'HIIT')", [gym2.id]);
    await client.query("insert into public.gym_entitlement_version(gym_id) values ($1) on conflict do nothing", [gym2.id]);
    await client.query('select public._copy_library($1, $2)', [primaryGym.id, gym2.id]);
    console.log(`Created Gym 2: ${gym2.name} [ID: ${gym2.id}]`);
  } else {
    console.log(`Gym 2 exists: ${gym2.name} [ID: ${gym2.id}]`);
  }
  await client.query(`
    insert into public.subscriptions(gym_id, plan_id, status, billing_cycle, current_period_start, current_period_end)
    values ($1, $2, 'active', 'monthly', now() - interval '10 days', now() + interval '20 days')
    on conflict (gym_id) do update set status = 'active', plan_id = $2, current_period_end = now() + interval '20 days';
  `, [gym2.id, growthPlanId]);

  // 3. Create Gym 3: Apex Athletics (Starter Plan)
  console.log('\n--- Creating Gym 3: Apex Athletics ---');
  const starterPlanRes = await client.query("select id from public.plans where key = 'starter'");
  const starterPlanId = starterPlanRes.rows[0].id;
  let gym3 = (await client.query("select id, name, slug from public.gyms where slug = 'apex-athletics'")).rows[0];
  if (!gym3) {
    const g3Res = await client.query(`
      insert into public.gyms(name, slug, status, legal_name, owner_name, owner_email, city, state, country)
      values ('Apex Athletics', 'apex-athletics', 'active', 'Apex Sports Ltd', 'Rohit Sharma', 'admin@apex.test', 'Mumbai', 'Maharashtra', 'India')
      returning id, name, slug;
    `);
    gym3 = g3Res.rows[0];
    await client.query("insert into public.exercise_categories(gym_id, name) values ($1, 'Strength'), ($1, 'Cardio'), ($1, 'Mobility'), ($1, 'Functional'), ($1, 'HIIT')", [gym3.id]);
    await client.query("insert into public.gym_entitlement_version(gym_id) values ($1) on conflict do nothing", [gym3.id]);
    await client.query('select public._copy_library($1, $2)', [primaryGym.id, gym3.id]);
    console.log(`Created Gym 3: ${gym3.name} [ID: ${gym3.id}]`);
  } else {
    console.log(`Gym 3 exists: ${gym3.name} [ID: ${gym3.id}]`);
  }
  await client.query(`
    insert into public.subscriptions(gym_id, plan_id, status, billing_cycle, current_period_start, current_period_end)
    values ($1, $2, 'active', 'monthly', now() - interval '5 days', now() + interval '25 days')
    on conflict (gym_id) do update set status = 'active', plan_id = $2, current_period_end = now() + interval '25 days';
  `, [gym3.id, starterPlanId]);

  // 4. User definitions
  const allUsers = [
    // Platform Owner
    {
      id: '00000000-0000-0000-0000-000000000099',
      email: 'owner@forgehq.test',
      fullName: 'HQ Platform Owner',
      gymId: null,
      role: 'platform_owner'
    },
    // Gym 1 (Primary - FORGE FITNESS)
    {
      id: '00000000-0000-0000-0000-000000000001',
      email: 'admin@forge.test',
      fullName: 'Primary Gym Admin',
      gymId: primaryGym.id,
      role: 'admin'
    },
    {
      id: '00000000-0000-0000-0000-000000000002',
      email: 'trainer@forge.test',
      fullName: 'Demo Trainer Alex',
      gymId: primaryGym.id,
      role: 'trainer',
      specialization: 'Strength & Conditioning'
    },
    {
      id: '00000000-0000-0000-0000-000000000003',
      email: 'client@forge.test',
      fullName: 'Demo Client Sam',
      gymId: primaryGym.id,
      role: 'client',
      age: 26,
      fitnessGoal: 'Muscle Hypertrophy & Core Strength'
    },
    // Gym 2 (Iron Pulse Fitness)
    {
      id: '00000000-0000-0000-0000-000000000021',
      email: 'admin@ironpulse.test',
      fullName: 'Iron Pulse Admin Vikram',
      gymId: gym2.id,
      role: 'admin'
    },
    {
      id: '00000000-0000-0000-0000-000000000022',
      email: 'trainer@ironpulse.test',
      fullName: 'Iron Pulse Trainer Marcus',
      gymId: gym2.id,
      role: 'trainer',
      specialization: 'HIIT & Functional Movement'
    },
    {
      id: '00000000-0000-0000-0000-000000000023',
      email: 'client@ironpulse.test',
      fullName: 'Iron Pulse Client Priya',
      gymId: gym2.id,
      role: 'client',
      age: 28,
      fitnessGoal: 'Cardio Endurance & Fat Loss'
    },
    // Gym 3 (Apex Athletics)
    {
      id: '00000000-0000-0000-0000-000000000031',
      email: 'admin@apex.test',
      fullName: 'Apex Admin Rohit',
      gymId: gym3.id,
      role: 'admin'
    },
    {
      id: '00000000-0000-0000-0000-000000000032',
      email: 'trainer@apex.test',
      fullName: 'Apex Trainer Daniel',
      gymId: gym3.id,
      role: 'trainer',
      specialization: 'Olympic Weightlifting'
    },
    {
      id: '00000000-0000-0000-0000-000000000033',
      email: 'client@apex.test',
      fullName: 'Apex Client Ananya',
      gymId: gym3.id,
      role: 'client',
      age: 23,
      fitnessGoal: 'Flexibility & Strength'
    }
  ];

  console.log('\n--- Creating & Configuring Users ---');
  for (const u of allUsers) {
    await setupAuthUser(client, u);
  }

  // Set up trainer assignments for Gym 2 and Gym 3
  await client.query(`
    insert into public.trainer_assignments(client_id, trainer_id, status, started_at, gym_id)
    values ('00000000-0000-0000-0000-000000000023', '00000000-0000-0000-0000-000000000022', 'active', now() - interval '14 days', $1)
    on conflict do nothing;
  `, [gym2.id]);

  await client.query(`
    insert into public.trainer_assignments(client_id, trainer_id, status, started_at, gym_id)
    values ('00000000-0000-0000-0000-000000000033', '00000000-0000-0000-0000-000000000032', 'active', now() - interval '7 days', $1)
    on conflict do nothing;
  `, [gym3.id]);

  await client.end();

  // Test sign in for EVERY user via Supabase Auth client
  console.log('\n--- Verifying Supabase Auth Credentials ---');
  const results = [];
  for (const u of allUsers) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: u.email,
      password: DEFAULT_PASSWORD
    });

    if (error) {
      console.error(`❌ FAILED login for ${u.email}:`, error.message);
      results.push({ email: u.email, role: u.role, status: 'FAILED: ' + error.message });
    } else {
      console.log(`✅ SUCCESS login for ${u.email} [${u.role}]: Session OK`);
      results.push({ email: u.email, role: u.role, status: 'SUCCESS' });
      await supabase.auth.signOut();
    }
  }

  console.log('\nVerification Summary:');
  console.table(results);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
