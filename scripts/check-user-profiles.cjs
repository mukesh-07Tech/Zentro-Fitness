const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

(async () => {
  const c = new Client(dbConfig);
  await c.connect();
  const res = await c.query(`
    select p.id, p.email, p.full_name, p.approval_status, p.gym_id, ur.role, g.name as gym_name
    from public.profiles p
    left join public.user_roles ur on ur.user_id = p.id
    left join public.gyms g on g.id = p.gym_id
  `);
  console.table(res.rows);
  await c.end();
})().catch(console.error);
