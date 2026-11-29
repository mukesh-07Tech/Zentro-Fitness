// Applies the SQL files in supabase/migrations (and seed.sql the first time) that have not been applied yet.
//   node scripts/run-migrations.cjs            apply everything pending
//   node scripts/run-migrations.cjs --status   show what is applied
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const { dbConfig } = require('./_env.cjs');

const dir = path.resolve(__dirname, '..', 'supabase', 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

(async () => {
  const client = new Client(dbConfig);
  await client.connect();
  await client.query('create table if not exists public.forge_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await client.query('select name from public.forge_migrations')).rows.map((r) => r.name));
  // Databases set up before this tracker existed already contain 0001 and 0002.
  if (!done.size) {
    const has = await client.query("select to_regclass('public.profiles') as t");
    if (has.rows[0].t) for (const f of files.filter((x) => x.startsWith('0001') || x.startsWith('0002'))) { await client.query('insert into public.forge_migrations(name) values ($1) on conflict do nothing', [f]); done.add(f); console.log('Recorded as already applied:', f); }
  }
  if (process.argv.includes('--status')) { files.forEach((f) => console.log(done.has(f) ? 'applied  ' : 'PENDING  ', f)); await client.end(); return; }
  for (const f of files) {
    if (done.has(f)) { console.log('skip (applied):', f); continue; }
    console.log('Applying', f, '...');
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    try {
      await client.query('begin'); await client.query(sql);
      await client.query('insert into public.forge_migrations(name) values ($1)', [f]); await client.query('commit');
      console.log('  OK');
      if (f.startsWith('0001')) { await client.query(fs.readFileSync(path.resolve(__dirname, '..', 'supabase', 'seed.sql'), 'utf8')).catch(() => {}); }
    } catch (e) {
      await client.query('rollback');
      console.error('  FAILED:', e.message); if (e.position) { const p = Number(e.position); console.error('  near:', sql.slice(Math.max(0, p - 120), p + 120)); }
      process.exitCode = 1; break;
    }
  }
  await client.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
