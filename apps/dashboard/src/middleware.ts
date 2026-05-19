import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const SESSION_COOKIE = 'varchatbot_session';
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Compute HMAC-SHA256 using Web Crypto API (Edge Runtime compatible)
 */
async function hmacSha256(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Constant-time comparison for hex strings (Edge Runtime compatible)
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Session token format: "<timestamp>.<shopDomain>.<hmac-hex>"
 * HMAC is over "<timestamp>.<shopDomain>" to bind the token to a specific merchant.
 *
 * Returns the embedded shop domain on success, null on failure.
 */
async function verifySession(cookieValue: string | undefined): Promise<string | null> {
  if (!cookieValue) return null;

  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;

  const parts = cookieValue.split('.');
  if (parts.length < 3) return null;

  const sig = parts[parts.length - 1];
  const shopDomain = parts.slice(1, parts.length - 1).join('.');
  const ts = parts[0];

  if (!ts || !shopDomain || !sig) return null;

  // Check expiry
  const issued = parseInt(ts, 10);
  if (isNaN(issued) || Date.now() - issued > SESSION_MAX_AGE_MS) return null;

  const payload = `${ts}.${shopDomain}`;
  try {
    const expected = await hmacSha256(secret, payload);
    if (!constantTimeEqual(sig, expected)) return null;
  } catch {
    return null;
  }

  return shopDomain;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Allow login page and auth API routes through without auth
  if (
    pathname.startsWith('/login') ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon')
  ) {
    return NextResponse.next();
  }

  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const shopDomain = await verifySession(session);

  if (!shopDomain) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Forward the authenticated shop domain to pages via a request header
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-varchatbot-shop', shopDomain);

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
