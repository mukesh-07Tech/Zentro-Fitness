import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, filterByFeature, limitLevel, limitPct, limitText, daysLeft, subscriptionNotice, fmtStorage, featuresForPath, ROUTE_FEATURES } from '../src/lib/entitlements.js';

const starter = { 'dashboard.main': 'core', 'workouts.plans': 'plan', 'reports.basic': 'plan' };

test('allowed: a feature the gym has unlocks, one it lacks does not', () => {
  assert.equal(allowed(starter, 'workouts.plans'), true);
  assert.equal(allowed(starter, 'tracking.sleep'), false);
});
test('allowed: with several keys ANY one unlocks, none locks', () => {
  assert.equal(allowed(starter, ['tracking.sleep', 'reports.basic']), true);
  assert.equal(allowed(starter, ['tracking.sleep', 'tracking.water']), false);
});
test('allowed: no requirement means allowed; empty feature map allows nothing that is required', () => {
  assert.equal(allowed(starter, null), true);
  assert.equal(allowed(starter, []), true);
  assert.equal(allowed({}, 'workouts.plans'), false);
  assert.equal(allowed(undefined, 'workouts.plans'), false);
});
test('allowed: inherited object keys are never treated as features', () => {
  assert.equal(allowed({}, 'toString'), false);
  assert.equal(allowed({}, 'constructor'), false);
});
test('two gyms with different plans see different sidebars (no hardcoded plan names)', () => {
  const links = [['/a', 'A', null, 'workouts.plans'], ['/b', 'B', null, 'tracking.sleep'], ['/c', 'C', null, null]];
  const growth = { ...starter, 'tracking.sleep': 'plan' };
  assert.deepEqual(filterByFeature(links, starter).map((l) => l[0]), ['/a', '/c']);
  assert.deepEqual(filterByFeature(links, growth).map((l) => l[0]), ['/a', '/b', '/c']);
});
test('limitLevel uses the configurable thresholds', () => {
  const l = (used) => ({ used, limit: 100, unlimited: false });
  assert.equal(limitLevel(l(74)), 'ok');
  assert.equal(limitLevel(l(75)), 'warning');
  assert.equal(limitLevel(l(90)), 'high');
  assert.equal(limitLevel(l(100)), 'limit');
  assert.equal(limitLevel(l(60), { warning: 50, high: 70, limit: 100 }), 'warning');
});
test('unlimited is explicit and never warns', () => {
  const u = { used: 999999, limit: null, unlimited: true };
  assert.equal(limitLevel(u), 'ok');
  assert.equal(limitPct(u), 0);
  assert.match(limitText(u), /unlimited/);
});
test('a limit of zero with usage reads as full, with no usage as empty', () => {
  assert.equal(limitPct({ used: 3, limit: 0, unlimited: false }), 100);
  assert.equal(limitPct({ used: 0, limit: 0, unlimited: false }), 0);
});
test('daysLeft rounds up and handles missing dates', () => {
  const now = Date.parse('2026-11-27T00:00:00Z');
  assert.equal(daysLeft('2026-11-30T00:00:00Z', now), 3);
  assert.equal(daysLeft('2026-11-27T10:00:00Z', now), 1);
  assert.equal(daysLeft(null, now), null);
});
test('subscriptionNotice covers the lifecycle without hardcoding plan names', () => {
  const now = Date.parse('2026-11-27T00:00:00Z');
  assert.equal(subscriptionNotice({ status: 'active' }, now), null);
  assert.equal(subscriptionNotice({ status: 'trial', trial_ends_at: '2026-12-30T00:00:00Z' }, now), null);
  assert.match(subscriptionNotice({ status: 'trial', trial_ends_at: '2026-11-29T00:00:00Z' }, now).text, /2 days/);
  for (const s of ['pending_payment', 'payment_failed', 'past_due', 'grace_period', 'expired', 'suspended', 'cancelled']) assert.ok(subscriptionNotice({ status: s }, now), s);
  assert.match(subscriptionNotice({ status: 'active', cancel_at_period_end: true }, now).text, /end/);
  assert.equal(subscriptionNotice(null).tone, 'bad');
});
test('storage formatting', () => {
  assert.equal(fmtStorage(512), '512 MB');
  assert.equal(fmtStorage(1024), '1 GB');
  assert.equal(fmtStorage(1536), '1.5 GB');
  assert.equal(fmtStorage(null), '—');
});
test('route table: every restricted route names at least one real feature key shape', () => {
  for (const [route, f] of Object.entries(ROUTE_FEATURES)) {
    for (const k of [].concat(f)) assert.match(k, /^[a-z_]+\.[a-z0-9_]+$/, `${route} -> ${k}`);
  }
  assert.equal(featuresForPath('/admin/dashboard-does-not-exist'), null);
});
