import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSession, validSession, sameOrigin, readBody, SESSION_SECONDS } from '../lib/control.mjs';

test('sessions reject tampering, expiry, missing secrets, and a rotated secret', () => {
  const secret = 'test-secret-that-is-at-least-32-chars';
  const now = 1700000000000;
  const token = makeSession(secret, now);
  assert.equal(validSession(token, secret, now), true);
  assert.equal(validSession(token + 'x', secret, now), false);
  assert.equal(validSession(token, 'different-secret', now), false);
  assert.equal(validSession(token, '', now), false);
  assert.equal(validSession(token, secret, now + SESSION_SECONDS * 1000), false);
});

test('mutations require an exact matching origin', () => {
  assert.equal(sameOrigin(new Request('http://localhost:3000/api/lock', { headers: { origin: 'http://localhost:3000' } })), true);
  assert.equal(sameOrigin(new Request('http://localhost:3000/api/lock', { headers: { origin: 'https://attacker.example' } })), false);
  assert.equal(sameOrigin(new Request('http://localhost:3000/api/lock')), false);
  assert.equal(sameOrigin(new Request('http://localhost:3000/api/lock', { headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } })), true);
  assert.equal(sameOrigin(new Request('http://localhost:3000/api/lock', { headers: { host: '127.0.0.1:3000', origin: 'http://localhost:3000' } })), false);
});

test('JSON body reader accepts valid requests and rejects oversized or malformed input', async () => {
  const request = body => new Request('http://localhost/api/lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.deepEqual(await readBody(request('{"command":"lock"}')), { command: 'lock' });
  await assert.rejects(readBody(request('x'.repeat(2049))));
  await assert.rejects(readBody(request('{')));
});
