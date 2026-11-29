#!/usr/bin/env node
// The ONLY way to create the first Platform Owner. Requires database credentials (DATABASE_URL), so it cannot be done from the website.
// Usage:  node scripts/provision-platform-owner.cjs owner@example.com [--confirm-email]
// The person must already have signed up (any sign-up form) with this email. Further staff are added by an existing Owner inside FORGE HQ > Settings > Staff.
const { Client } = require('pg');
const { dbConfig } = require('./_env.cjs');

(async () => {
  const email = (process.argv[2] || '').trim().toLowerCase();
  const confirm = process.argv.includes('--confirm-email');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('Usage: node scripts/provision-platform-owner.cjs owner@example.com [--confirm-email]'); process.exit(1); }
  const c = new Client(dbConfig); await c.connect();
  try {
    await c.query('begin');
    const u = (await c.query('select id, email_confirmed_at from auth.users where lower(email) = $1', [email])).rows[0];
    if (!u) throw new Error('No account with that email. Sign up first, then run this again.');
    if (!u.email_confirmed_at) {
      if (!confirm) throw new Error('That email is not verified. Verify it, or re-run with --confirm-email if you are certain it is yours.');
      await c.query('update auth.users set email_confirmed_at = now() where id = $1', [u.id]);
    }
    const p = (await c.query('select gym_id from public.profiles where id = $1', [u.id])).rows[0];
    if (p && p.gym_id) throw new Error('This account belongs to a gym. Platform staff must use a separate account.');
    await c.query(`insert into public.platform_users(user_id, role) values ($1, 'owner')
                   on conflict (user_id) do update set role = 'owner', is_active = true, updated_at = now()`, [u.id]);
    await c.query(`insert into public.audit_logs(action, entity, entity_id, details) values ('platform_owner_provisioned', 'platform_users', $1, $2)`, [u.id, JSON.stringify({ email, via: 'script' })]);
    await c.query('commit');
    console.log(`OK: ${email} is now a Platform Owner. They sign in at the normal login page and are taken to FORGE HQ.`);
  } catch (e) { await c.query('rollback'); console.error('FAILED:', e.message); process.exitCode = 1; }
  finally { await c.end(); }
})();
