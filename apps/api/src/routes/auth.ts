import { Router } from 'express';
import crypto from 'crypto';
import IORedis from 'ioredis';
import { db } from '@chatbot/db';
import { encrypt, generateSecret } from '@chatbot/shared';

export const authRouter = Router();

const SHOPIFY_APP_KEY = process.env.SHOPIFY_APP_KEY!;
const SHOPIFY_APP_SECRET = process.env.SHOPIFY_APP_SECRET!;
const SHOPIFY_SCOPES = process.env.SHOPIFY_SCOPES ?? 'read_products,read_inventory,write_themes';
const APP_URL = process.env.SHOPIFY_APP_URL!;
const NONCE_TTL_SECONDS = 10 * 60; // 10 minutes

// Redis for nonce storage — survives restarts, works across multiple pods
const redis = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
  keyPrefix: 'chatbot:auth:',
});

// ── GET /api/auth?shop= ───────────────────────────────────
// Step 1: Redirect merchant to Shopify OAuth consent screen
authRouter.get('/', async (req, res) => {
  const shop = req.query.shop as string;
  if (!shop || !shop.endsWith('.myshopify.com')) {
    return res.status(400).json({ error: 'Invalid shop parameter' });
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  await redis.set(`nonce:${nonce}`, shop, 'EX', NONCE_TTL_SECONDS);

  const redirectUri = `${APP_URL}/api/auth/callback`;
  const authUrl =
    `https://${shop}/admin/oauth/authorize` +
    `?client_id=${SHOPIFY_APP_KEY}` +
    `&scope=${SHOPIFY_SCOPES}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${nonce}`;

  res.redirect(authUrl);
});

// ── GET /api/auth/callback ────────────────────────────────
// Step 2: Exchange code for access token and upsert tenant
authRouter.get('/callback', async (req, res) => {
  const { shop, code, state, hmac } = req.query as Record<string, string>;

  // ── Verify nonce via Redis ──────────────────────────────
  const storedShop = await redis.get(`nonce:${state}`);
  if (!storedShop || storedShop !== shop) {
    return res.status(403).json({ error: 'Invalid or expired state' });
  }
  await redis.del(`nonce:${state}`);

  // ── Verify HMAC ───────────────────────────────────────
  const params = Object.entries(req.query)
    .filter(([k]) => k !== 'hmac')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const expectedHmac = crypto
    .createHmac('sha256', SHOPIFY_APP_SECRET)
    .update(params)
    .digest('hex');

  const hmacBuf = Buffer.from(hmac);
  const expectedBuf = Buffer.from(expectedHmac);
  if (
    hmacBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(hmacBuf, expectedBuf)
  ) {
    return res.status(403).json({ error: 'HMAC verification failed' });
  }

  try {
    // ── Exchange code for access token ────────────────────
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: SHOPIFY_APP_KEY,
        client_secret: SHOPIFY_APP_SECRET,
        code,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const { access_token } = await tokenRes.json() as { access_token: string };
    if (!access_token) return res.status(400).json({ error: 'Failed to get access token' });

    // ── Upsert tenant (idempotent install) ────────────────
    const encryptedToken = encrypt(access_token);
    const webhookSecret = generateSecret();

    await db.query(
      `INSERT INTO tenants (shop_domain, widget_origin, access_token, webhook_secret, status)
       VALUES ($1, $1, $2, $3, 'active')
       ON CONFLICT (shop_domain) DO UPDATE
         SET access_token = EXCLUDED.access_token,
             widget_origin = EXCLUDED.widget_origin,
             status = 'active',
             updated_at = NOW()`,
      [shop, encryptedToken, webhookSecret]
    );

    // ── Register mandatory webhooks with Shopify ──────────
    await registerWebhooks(shop, access_token).catch((err) =>
      console.error('[auth/callback] Webhook registration failed (non-blocking):', err)
    );

    // ── Set API URL metafield so storefront widget can find this server ──
    await setApiUrlMetafield(shop, access_token).catch((err) =>
      console.error('[auth/callback] Metafield set failed (non-blocking):', err)
    );

    // Redirect to dashboard — issue a short-lived shop token via Redis so
    // the dashboard can bootstrap a per-merchant session without a password
    const shopToken = crypto.randomBytes(32).toString('hex');
    await redis.set(`shoptoken:${shopToken}`, shop, 'EX', 5 * 60); // 5 min TTL

    const dashboardUrl =
      `${process.env.NEXT_PUBLIC_APP_URL}/dashboard?shop=${encodeURIComponent(shop)}&token=${shopToken}`;
    res.redirect(dashboardUrl);
  } catch (err) {
    console.error('[auth/callback]', err);
    res.status(500).json({ error: 'OAuth callback failed' });
  }
});

// ── Webhook Registration ─────────────────────────────────
// Called after successful OAuth to ensure Shopify sends events to our API
async function registerWebhooks(shop: string, accessToken: string): Promise<void> {
  const webhookTopics = [
    { topic: 'products/create', address: `${APP_URL}/api/webhooks/products` },
    { topic: 'products/update', address: `${APP_URL}/api/webhooks/products` },
    { topic: 'inventory_levels/update', address: `${APP_URL}/api/webhooks/inventory` },
    { topic: 'app/uninstalled', address: `${APP_URL}/api/webhooks/uninstall` },
    // GDPR mandatory webhooks — required for Shopify app review
    { topic: 'customers/data_request', address: `${APP_URL}/api/webhooks/gdpr/customers_data_request` },
    { topic: 'customers/redact', address: `${APP_URL}/api/webhooks/gdpr/customers_redact` },
    { topic: 'shop/redact', address: `${APP_URL}/api/webhooks/gdpr/shop_redact` },
  ];

  for (const { topic, address } of webhookTopics) {
    try {
      const response = await fetch(`https://${shop}/admin/api/2024-04/webhooks.json`, {
        method: 'POST',
        headers: {
          'X-Shopify-Access-Token': accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          webhook: { topic, address, format: 'json' },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const body = await response.text();
        // 422 = already registered (idempotent, ignore)
        if (response.status !== 422) {
          console.warn(`[auth] Webhook ${topic} registration failed: ${response.status} ${body.slice(0, 200)}`);
        }
      }
    } catch (err) {
      console.warn(`[auth] Webhook ${topic} registration error:`, err);
    }
  }
}

// ── Set API URL Metafield ─────────────────────────────────
// Writes shop.metafields.varchatbot.api_url so the Liquid block can resolve the
// API base URL without hardcoding it.
async function setApiUrlMetafield(shop: string, accessToken: string): Promise<void> {
  await fetch(`https://${shop}/admin/api/2024-04/metafields.json`, {
    method: 'POST',
    headers: {
      'X-Shopify-Access-Token': accessToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      metafield: {
        namespace: 'varchatbot',
        key: 'api_url',
        value: APP_URL,
        type: 'single_line_text_field',
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
}

// ── POST /api/auth/shoptoken ──────────────────────────────
// Dashboard exchanges a one-time shoptoken (issued after OAuth) for the
// shop domain so it can bootstrap a per-merchant session cookie.
authRouter.post('/shoptoken', async (req, res) => {
  const { token } = req.body as { token?: string };
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'token required' });
  }

  const shop = await redis.get(`shoptoken:${token}`);
  if (!shop) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // One-time use — delete immediately
  await redis.del(`shoptoken:${token}`);

  res.json({ shop });
});
