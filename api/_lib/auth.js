import crypto from 'node:crypto';

const COOKIE_NAME = 'lk_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export function isAuthConfigured() {
  return Boolean(process.env.APP_PASSWORD);
}

function getSigningKey() {
  const base =
    process.env.AUTH_SECRET ||
    `lk-session-v1:${process.env.APP_PASSWORD || ''}:${process.env.DATABASE_URL || ''}`;
  return crypto.createHash('sha256').update(base).digest();
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken() {
  const payload = JSON.stringify({
    v: 1,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  });
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifyPassword(input) {
  const expected = process.env.APP_PASSWORD;
  if (!expected || typeof input !== 'string') return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseCookie(header, name) {
  if (!header) return null;
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function isAuthenticated(request) {
  if (!isAuthConfigured()) return false;
  const token = parseCookie(request.headers.get('cookie'), COOKIE_NAME);
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot === -1) return false;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = signPayload(payloadB64);

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function buildSessionCookie(request, token) {
  const isSecure =
    request.url.startsWith('https://') ||
    request.headers.get('x-forwarded-proto') === 'https';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearCookie(request) {
  const isSecure =
    request.url.startsWith('https://') ||
    request.headers.get('x-forwarded-proto') === 'https';
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}
