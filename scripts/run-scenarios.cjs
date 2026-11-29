// Runs the database scenario suites against the database in DATABASE_URL. Use a LOCAL or TEST database, never production:
// each suite runs in one transaction that is rolled back, but it does create users and call functions.
//   node scripts/run-scenarios.cjs            (runs both suites)
//   node scripts/run-scenarios.cjs saas       (only the multi-gym SaaS suite)
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const { dbConfig } = require('./_env.cjs');

const suites = { core: 'supabase/tests/scenarios.sql', saas: 'supabase/tests/saas_scenarios.sql' };
const pick = process.argv[2] ? [process.argv[2]] : Object.keys(suites);

(async () => {
  let failed = false;
  for (const name of pick) {
    if (!suites[name]) { console.error(`Unknown suite "${name}". Use: ${Object.keys(suites).join(', ')}`); process.exit(2); }
    const client = new Client(dbConfig); await client.connect();
    let passes = 0;
    client.on('notice', (m) => { if (/^PASS/.test(m.message)) passes++; console.log(m.message); });
    console.log(`\n=== ${name}: ${suites[name]} ===`);
    try { await client.query(fs.readFileSync(path.resolve(__dirname, '..', suites[name]), 'utf8')); console.log(`\n${name}: ${passes} checks passed (transaction rolled back).`); }
    catch (err) { failed = true; console.error(`\n${name}: FAILED after ${passes} passing checks: ${err.message}`); }
    finally { await client.end(); }
  }
  process.exit(failed ? 1 : 0);
})();
