const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

async function run() {
  const client = new Client(dbConfig);
  await client.connect();
  const plans = await client.query('select id, name from public.membership_plans');
  const cats = await client.query('select id, name from public.exercise_categories');
  console.log('Plans:', plans.rows);
  console.log('Categories:', cats.rows);
  await client.end();
}
run();

