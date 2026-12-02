import { NextResponse } from 'next/server';
import { config, authorized, sameOrigin, readBody, equal, makeSession, COOKIE, SESSION_SECONDS, json } from '../../../lib/control.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const settings = config();
    return json({ mode: settings.mode, authenticated: authorized(request, settings) });
  } catch (error) { return json({ error: error.message }, 503); }
}

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: 'Request origin rejected.' }, 403);
  try {
    const settings = config();
    let body;
    try { body = await readBody(request); } catch { return json({ error: 'Invalid request.' }, 400); }
    if (settings.mode !== 'demo' && (typeof body?.password !== 'string' || !equal(body.password, settings.password))) {
      // Slow failed local login attempts. This is not a distributed rate limiter.
      await new Promise(resolve => setTimeout(resolve, 750));
      return json({ error: 'Incorrect access password.' }, 401);
    }
    const response = NextResponse.json({ authenticated: true, mode: settings.mode });
    response.headers.set('Cache-Control', 'no-store');
    if (settings.mode !== 'demo') response.cookies.set(COOKIE, makeSession(settings.secret), {
      httpOnly: true, secure: new URL(request.url).protocol === 'https:', sameSite: 'strict', path: '/', maxAge: SESSION_SECONDS,
    });
    return response;
  } catch (error) { return json({ error: error.message }, 503); }
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return json({ error: 'Request origin rejected.' }, 403);
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set(COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}
