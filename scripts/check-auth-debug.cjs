const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

(async () => {
  const c = new Client(dbConfig);
  await c.connect();

  // Check if pg_stat_statements extension exists and recent calls
  try {
    const stmts = await c.query(`
      select query, calls, total_exec_time 
      from pg_stat_statements 
      order by calls desc limit 10
    `);
    console.log('Statements:', stmts.rows);
  } catch (e) {
    console.log('pg_stat_statements error:', e.message);
  }

  // Check grants on schema auth
  const grants = await c.query(`
    select grantee, privilege_type 
    from information_schema.schema_privileges 
    where schema_name = 'auth'
  `);
  console.log('Auth schema grants:', grants.rows);

  // Check grants on auth.users table
  const uGrants = await c.query(`
    select grantee, privilege_type
    from information_schema.table_privileges
    where table_schema = 'auth' and table_name = 'users'
  `);
  console.log('auth.users grants:', uGrants.rows);

  await c.end();
})().catch(console.error);

