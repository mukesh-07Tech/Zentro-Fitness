const { Client } = require('pg');
const { createClient } = require('@supabase/supabase-js');

const { dbConfig } = require('./_env.cjs');
const config = dbConfig;

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

const demoUsers = [
  {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@forge.test',
    password: 'Password123!',
    role: 'admin',
    fullName: 'Demo Admin'
  },
  {
    id: '00000000-0000-0000-0000-000000000002',
    email: 'trainer@forge.test',
    password: 'Password123!',
    role: 'trainer',
    fullName: 'Demo Trainer',
    specialization: 'Strength & Conditioning'
  },
  {
    id: '00000000-0000-0000-0000-000000000003',
    email: 'client@forge.test',
    password: 'Password123!',
    role: 'client',
    fullName: 'Demo Client',
    age: 26,
    fitnessGoal: 'Muscle Gain'
  }
];

async function main() {
  const client = new Client(dbConfig);
  await client.connect();
  console.log('Connected to DB');

  for (const u of demoUsers) {
    console.log(`Setting up demo user: ${u.email} (${u.role})...`);

    // 1. Delete if already exists to ensure clean state
    await client.query(`DELETE FROM auth.users WHERE id = $1 OR email = $2;`, [u.id, u.email]);

    // 2. Insert into auth.users
    await client.query(`
      INSERT INTO auth.users (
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
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        $1,
        'authenticated',
        'authenticated',
        $2,
        extensions.crypt($3, extensions.gen_salt('bf', 10)),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('sub', $1::text, 'email', $2::text, 'full_name', $4::text, 'requested_role', $5::text),
        now(),
        now(),
        '',
        '',
        '',
        ''
      );
    `, [u.id, u.email, u.password, u.fullName, u.role === 'admin' ? 'client' : u.role]);

    // 3. Insert identity
    await client.query(`
      INSERT INTO auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        provider_id,
        last_sign_in_at,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        $1::uuid,
        jsonb_build_object('sub', $1::text, 'email', $2::text, 'email_verified', true),
        'email',
        $1::text,
        now(),
        now(),
        now()
      );
    `, [u.id, u.email]);

    // 4. Update profile to approved
    await client.query(`
      UPDATE public.profiles 
      SET full_name = $2, approval_status = 'approved', requested_role = $3
      WHERE id = $1;
    `, [u.id, u.fullName, u.role === 'admin' ? 'client' : u.role]);

    // 5. Insert role
    await client.query(`
      INSERT INTO public.user_roles (user_id, role)
      VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
    `, [u.id, u.role]);

    // 6. Profiles specific to role
    if (u.role === 'trainer') {
      await client.query(`
        INSERT INTO public.trainer_profiles (id, specialization, experience_years)
        VALUES ($1, $2, 5)
        ON CONFLICT (id) DO UPDATE SET specialization = EXCLUDED.specialization;
      `, [u.id, u.specialization]);
    } else if (u.role === 'client') {
      await client.query(`
        INSERT INTO public.client_profiles (id, age, fitness_goal)
        VALUES ($1, $2, $3)
        ON CONFLICT (id) DO UPDATE SET age = EXCLUDED.age, fitness_goal = EXCLUDED.fitness_goal;
      `, [u.id, u.age, u.fitnessGoal]);
    }
  }

  await client.end();
  console.log('\nTesting Supabase Auth signInWithPassword for all demo accounts:');

  for (const u of demoUsers) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: u.email,
      password: u.password
    });
    if (error) {
      console.error(`FAILED login for ${u.email}:`, error.message);
    } else {
      console.log(`SUCCESS login for ${u.email}: user ID ${data.user.id}`);
      await supabase.auth.signOut();
    }
  }
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
