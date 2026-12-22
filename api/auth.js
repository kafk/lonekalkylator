import { metric } from '@vercel/functions';
import {
  buildClearCookie,
  buildSessionCookie,
  createSessionToken,
  isAuthConfigured,
  isAuthenticated,
  verifyPassword,
} from './_lib/auth.js';
import { isDbConfigured } from './_lib/db.js';

export async function GET(request) {
  return Response.json(
    {
      authenticated: isAuthenticated(request),
      authConfigured: isAuthConfigured(),
      dbConfigured: isDbConfigured(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request) {
  try {
    if (!isAuthConfigured()) {
      return Response.json(
        { error: 'APP_PASSWORD saknas i Vercel-inställningarna.' },
        { status: 503 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!verifyPassword(password)) {
      metric('auth.login', 1, { outcome: 'invalid_password' });
      return Response.json({ error: 'Fel lösenord.' }, { status: 401 });
    }

    const token = createSessionToken();
    metric('auth.login', 1, { outcome: 'success' });
    return Response.json(
      { ok: true, authenticated: true },
      {
        headers: {
          'Set-Cookie': buildSessionCookie(request, token),
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err) {
    console.error('Auth POST failed:', err);
    metric('auth.login', 1, { outcome: 'error' });
    return Response.json({ error: 'Inloggning misslyckades.' }, { status: 500 });
  }
}

export async function DELETE(request) {
  return Response.json(
    { ok: true, authenticated: false },
    {
      headers: {
        'Set-Cookie': buildClearCookie(request),
        'Cache-Control': 'no-store',
      },
    }
  );
}
