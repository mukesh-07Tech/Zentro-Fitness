import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTE_FEATURES } from '../src/lib/entitlements.js';

const dir = new URL('../supabase/migrations/', import.meta.url);
const sql = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
const m6 = sql('0006_multitenancy.sql'), m7 = sql('0007_saas_plans_features_billing.sql'), m8 = sql('0008_hq_operations.sql');

// the seeded catalog: lines like  ('dashboard.main','Main dashboard',...
const catalog = new Set([...m7.matchAll(/^\s*\('([a-z_]+\.[a-z0-9_]+)','[^']+','/gm)].map((x) => x[1]));
const keyShape = /\b([a-z_]+\.[a-z0-9_]+)\b/;

test('the seeded catalog is not empty and every key has a category that is seeded', () => {
  assert.ok(catalog.size >= 40, `only ${catalog.size} keys parsed`);
  const cats = new Set([...m7.matchAll(/\('([a-z]+)','[A-Za-z ]+',\d+\)/g)].map((x) => x[1]));
  for (const k of catalog) assert.ok(cats.has(k.split('.')[0]), `no category for ${k}`);
});
test('every feature key the frontend routes rely on exists in the seeded catalog', () => {
  for (const [route, f] of Object.entries(ROUTE_FEATURES)) for (const k of [].concat(f)) assert.ok(catalog.has(k), `${route} needs unknown feature ${k}`);
});
test('every feature key used by RLS gates exists in the seeded catalog', () => {
  const gate = m7.slice(m7.indexOf('Backend enforcement of features'));
  const keys = [...gate.matchAll(/\{([a-z_.0-9,]+)\}/g)].flatMap((x) => x[1].split(','));
  assert.ok(keys.length > 20);
  for (const k of keys) assert.ok(catalog.has(k), `RLS gate uses unknown feature ${k}`);
});
test('every feature key checked inside SECURITY DEFINER functions exists in the seeded catalog', () => {
  const used = [...(m6 + m8).matchAll(/(?:_require_feature|has_feature|gym_has_feature)\((?:[^'()]*,\s*)?'([a-z_]+\.[a-z0-9_]+)'/g)].map((x) => x[1]);
  const caseKeys = [...(m6 + m7).matchAll(/'((?:attendance|reports)\.[a-z_]+)'/g)].map((x) => x[1]);
  assert.ok(used.length + caseKeys.length > 8);
  for (const k of [...used, ...caseKeys]) assert.ok(catalog.has(k), `function checks unknown feature ${k}`);
});
test('plan feature arrays only name features that exist', () => {
  const block = m7.slice(m7.indexOf("starter := array["), m7.indexOf("insert into public.plan_features"));
  for (const k of [...block.matchAll(/'([a-z_]+\.[a-z0-9_]+)'/g)].map((x) => x[1])) assert.ok(catalog.has(k), `plan array names unknown feature ${k}`);
});
test('core features are exactly the ones every gym must always keep', () => {
  const core = [...m7.matchAll(/^\s*\('([a-z_]+\.[a-z0-9_]+)','[^']+','[^']*',true,/gm)].map((x) => x[1]).sort();
  assert.deepEqual(core, ['communication.notifications', 'dashboard.main', 'platform.subscription', 'platform.support']);
});
test('no migration hardcodes a plan name inside a permission decision', () => {
  // entitlement functions must be data-driven: no plan key literals inside gym_has_feature / gym_limit / feature_gate
  for (const fn of ['gym_has_feature', 'gym_limit', 'feature_gate', 'sub_entitled']) {
    const i = m7.indexOf(`function public.${fn}(`); assert.ok(i > 0, fn);
    const body = m7.slice(i, m7.indexOf('$$;', m7.indexOf('$$', i) + 2));
    assert.doesNotMatch(body, /'(starter|growth|professional|enterprise)'/, `${fn} hardcodes a plan`);
  }
});
