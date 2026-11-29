const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

async function run() {
  const client = new Client(dbConfig);
  await client.connect();
  
  const users = await client.query(`
    select u.id, u.email, p.full_name, p.approval_status, r.role
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join public.user_roles r on r.user_id = u.id
    order by r.role, p.full_name
  `);
  console.log('USERS & ROLES:');
  console.table(users.rows);

  const assignments = await client.query(`
    select a.id, a.client_id, cp.full_name as client_name, a.trainer_id, tp.full_name as trainer_name, a.status
    from public.trainer_assignments a
    join public.profiles cp on cp.id = a.client_id
    join public.profiles tp on tp.id = a.trainer_id
  `);
  console.log('\nTRAINER ASSIGNMENTS:');
  console.table(assignments.rows);

  await client.end();
}
run();

