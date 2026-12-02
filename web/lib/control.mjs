import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'lock_session';
export const SESSION_SECONDS = 60 * 60 * 8;

export function config() {
  const mode = process.env.CONTROL_MODE || 'demo';
  if (!['demo', 'aws', 'emqx'].includes(mode)) throw new Error('CONTROL_MODE must be demo, aws, or emqx.');
  const password = process.env.CONTROL_PASSWORD || '';
  const secret = process.env.SESSION_SECRET || '';
  if (mode !== 'demo' && (password.length < 12 || secret.length < 32)) {
    throw new Error('Set CONTROL_PASSWORD (12+ characters) and SESSION_SECRET (32+ characters) before using live controls.');
  }
  const topic = mode === 'aws' ? process.env.AWS_COMMAND_TOPIC : undefined;
  return { mode, password, secret, topic: topic || 'devices/BEC038-capstone-thing-medalla/commands' };
}

export function equal(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function sign(value, secret) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function makeSession(secret, now = Date.now()) {
  const expires = String(Math.floor(now / 1000) + SESSION_SECONDS);
  return `${expires}.${sign(expires, secret)}`;
}

export function validSession(token, secret, now = Date.now()) {
  if (!token || !secret) return false;
  const [expires, signature, extra] = token.split('.');
  return !extra && /^\d+$/.test(expires) && Number(expires) > Math.floor(now / 1000)
    && Number(expires) <= Math.floor(now / 1000) + SESSION_SECONDS
    && !!signature && equal(signature, sign(expires, secret));
}

export function authorized(request, settings) {
  if (settings.mode === 'demo') return true;
  return validSession(request.cookies.get(COOKIE)?.value, settings.secret);
}

export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  // Next.js can normalize the URL hostname to localhost in development.
  // Use the actual incoming Host so 127.0.0.1 and custom deployment hosts work.
  const expected = new URL(request.url);
  expected.host = request.headers.get('host') || expected.host;
  return !!origin && origin === expected.origin;
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function readBody(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new Error('Expected JSON.');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body.');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2048) { await reader.cancel(); throw new Error('Request too large.'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
