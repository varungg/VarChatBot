import { NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';

const SESSION_COOKIE = 'varchatbot_session';

/**
 * Issue a per-merchant session cookie.
 * Token format: "<timestamp>.<shopDomain>.<hmac-hex>"
 * HMAC signs "<timestamp>.<shopDomain>" to bind the cookie to a specific merchant.
 */
function issueSessionCookie(shopDomain: string): NextResponse {
  const secret = process.env.NEXTAUTH_SECRET!;
  const ts = String(Date.now());
  const payload = `${ts}.${shopDomain}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  const token = `${ts}.${shopDomain}.${sig}`;

  const response = NextResponse.json({ ok: true, shop: shopDomain });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 24 * 60 * 60, // 24 hours
    path: '/',
  });
  return response;
}

/**
 * POST /api/auth/login
 *
 * Supports two authentication flows:
 *
 * 1. Shopify OAuth shoptoken exchange (primary):
 *    Body: { shoptoken: string, shop: string }
 *    Exchanges the one-time token (issued by the API after OAuth) for a session.
 *
 * 2. Manual password login (fallback for admin / non-OAuth access):
 *    Body: { password: string, shop: string }
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as {
    shoptoken?: string;
    password?: string;
    shop?: string;
  };

  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Server misconfiguration: NEXTAUTH_SECRET missing' }, { status: 500 });
  }

  // ── Flow 1: Shopify OAuth shoptoken exchange ─────────────
  if (body.shoptoken && body.shop) {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    const exchangeRes = await fetch(`${apiUrl}/api/auth/shoptoken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: body.shoptoken }),
    }).catch(() => null);

    if (!exchangeRes || !exchangeRes.ok) {
      return NextResponse.json({ error: 'Invalid or expired shop token' }, { status: 401 });
    }

    const { shop } = await exchangeRes.json() as { shop: string };

    // Double-check the shop in the token matches what the client claimed
    if (shop !== body.shop) {
      return NextResponse.json({ error: 'Shop mismatch' }, { status: 401 });
    }

    return issueSessionCookie(shop);
  }

  // ── Flow 2: Password-based login (fallback) ───────────────
  if (body.password && body.shop) {
    const expectedPassword = process.env.DASHBOARD_PASSWORD;
    if (!expectedPassword) {
      return NextResponse.json({ error: 'Password login not configured' }, { status: 500 });
    }

    const pwBuf = Buffer.from(body.password);
    const expectedBuf = Buffer.from(expectedPassword);
    if (pwBuf.length !== expectedBuf.length || !timingSafeEqual(pwBuf, expectedBuf)) {
      return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
    }

    return issueSessionCookie(body.shop);
  }

  return NextResponse.json({ error: 'shoptoken+shop or password+shop required' }, { status: 400 });
}
