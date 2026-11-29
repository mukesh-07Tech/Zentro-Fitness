const { Client } = require('pg');

const { dbConfig } = require('./_env.cjs');
const config = dbConfig;

async function verify() {
  const client = new Client(config);
  await client.connect();

  const tables = await client.query(`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name;
  `);
  console.log(`Tables in public schema (${tables.rows.length}):`);
  console.log(tables.rows.map(r => r.table_name).join(', '));

  const plans = await client.query(`SELECT name, price_inr, duration_days FROM public.membership_plans;`);
  console.log('\nSeeded Membership Plans:');
  console.table(plans.rows);

  const categories = await client.query(`SELECT name FROM public.exercise_categories;`);
  console.log('Seeded Exercise Categories:');
  console.table(categories.rows);

  await client.end();
}

verify();

