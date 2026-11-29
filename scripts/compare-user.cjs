const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

(async () => {
  const c = new Client(dbConfig);
  await c.connect();
  const res = await c.query("select * from auth.users where email like 'testuser%' order by created_at desc limit 1");
  const user = res.rows[0];
  console.log('Real signup user:', {
    id: user.id,
    email: user.email,
    raw_app_meta_data: user.raw_app_meta_data,
    raw_user_meta_data: user.raw_user_meta_data,
    instance_id: user.instance_id,
    aud: user.aud,
    role: user.role,
    is_super_admin: user.is_super_admin
  });

  const idens = await c.query("select * from auth.identities where user_id = $1", [user.id]);
  console.log('Real signup identities:', idens.rows[0]);

  await c.end();
})().catch(console.error);

