import test from 'node:test';
import assert from 'node:assert/strict';
import { signQr, verifyQr } from '../supabase/functions/_shared/qrToken.js';

const secret = 'test-secret-0123456789abcdef';
const payload = (exp) => ({ t: 'trainer-1', j: 'token-1', d: '2026-11-10', exp });
const now = Date.UTC(2026, 10, 10, 6, 0, 0);

test('a signed token verifies and returns its payload', async () => {
  const tok = await signQr(payload(now / 1000 + 3600), secret);
  assert.deepEqual(await verifyQr(tok, secret, now), payload(now / 1000 + 3600));
});
test('rejects expired tokens', async () => {
  const tok = await signQr(payload(now / 1000 - 1), secret);
  await assert.rejects(verifyQr(tok, secret, now), /expired/);
});
test('rejects a token signed with another secret', async () => {
  const tok = await signQr(payload(now / 1000 + 3600), 'another-secret-0123456789abc');
  await assert.rejects(verifyQr(tok, secret, now), /bad_signature/);
});
test('rejects a tampered payload (e.g. another trainer)', async () => {
  const tok = await signQr(payload(now / 1000 + 3600), secret);
  const [body, sig] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ ...payload(now / 1000 + 3600), t: 'trainer-2' })).toString('base64url');
  assert.notEqual(forged, body);
  await assert.rejects(verifyQr(forged + '.' + sig, secret, now), /bad_signature/);
});
test('rejects malformed input and short secrets', async () => {
  for (const bad of ['', 'abc', 'a.b.c', null, undefined]) await assert.rejects(verifyQr(bad, secret, now), /malformed|bad_signature/);
  await assert.rejects(signQr(payload(1), 'short'), /secret/);
});
