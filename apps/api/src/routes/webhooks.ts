import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { db } from '@chatbot/db';
import { ingestionQueue } from '../lib/ingestionQueue.js';

export const webhooksRouter = Router();

/**
 * Shopify Webhook middleware — verifies HMAC using the app secret.
 *
 * Shopify signs webhooks with the app secret (not the per-tenant webhook_secret).
 * The per-tenant webhook_secret is for OUR widget requests.
 * Shopify always uses SHOPIFY_APP_SECRET for webhook HMAC.
 *
 * Important: Respond 200 ASAP to avoid Shopify retrying. Handle errors async.
 */
function verifyShopifyWebhook(req: Request & { rawBody?: Buffer }, res: Response, next: NextFunction) {
  const hmacHeader = req.headers['x-shopify-hmac-sha256'] as string;
  const body = req.rawBody?.toString('utf8') ?? '';

  if (!hmacHeader) {
    return res.status(401).json({ error: 'Missing HMAC' });
  }

  const appSecret = process.env.SHOPIFY_APP_SECRET;
  if (!appSecret) {
    console.error('[webhook] SHOPIFY_APP_SECRET not configured');
    return res.status(500).end();
  }

  const expected = crypto
    .createHmac('sha256', appSecret)
    .update(body)
    .digest('base64');

  const receivedBuf = Buffer.from(hmacHeader);
  const expectedBuf = Buffer.from(expected);
  const valid =
    receivedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(receivedBuf, expectedBuf);

  if (!valid) {
    return res.status(403).json({ error: 'HMAC verification failed' });
  }
  next();
}

webhooksRouter.use(verifyShopifyWebhook);

// ── Helper: resolve tenant from shop domain ──────────────
async function resolveTenant(shop: string): Promise<{ id: string } | null> {
  const { rows } = await db.query(
    `SELECT id FROM tenants WHERE shop_domain = $1 AND status = 'active'`,
    [shop]
  );
  return rows[0] ?? null;
}

// ── products/create + products/update ────────────────────
webhooksRouter.post('/products', async (req, res) => {
  // ACK immediately — Shopify expects 200 within 5 seconds
  res.status(200).end();

  const shop = req.headers['x-shopify-shop-domain'] as string;

  try {
    const tenant = await resolveTenant(shop);
    if (!tenant) return;

    // Find the Shopify API knowledge source for this tenant
    const { rows: [source] } = await db.query(
      `SELECT id FROM knowledge_sources
       WHERE tenant_id = $1 AND source_type = 'shopify_api' AND status = 'active'
       LIMIT 1`,
      [tenant.id]
    );

    if (source) {
      await ingestionQueue.add('ingest', {
        tenantId: tenant.id,
        knowledgeSourceId: source.id,
      }, {
        priority: 10, // High priority for real-time sync
        delay: 2000,  // Small delay to batch rapid fire events
      });
    }
  } catch (err) {
    console.error('[webhook/products]', err);
  }
});

// ── app/uninstalled ──────────────────────────────────────
webhooksRouter.post('/uninstall', async (req, res) => {
  res.status(200).end();

  const shop = req.headers['x-shopify-shop-domain'] as string;

  try {
    await db.query(
      `UPDATE tenants SET status = 'churned', updated_at = NOW()
       WHERE shop_domain = $1`,
      [shop]
    );
    console.log(`[webhook/uninstall] Tenant churned: ${shop}`);
  } catch (err) {
    console.error('[webhook/uninstall]', err);
  }
});

// ── inventory_levels/update ──────────────────────────────
webhooksRouter.post('/inventory', async (req, res) => {
  res.status(200).end();

  const shop = req.headers['x-shopify-shop-domain'] as string;
  const { inventory_item_id } = req.body;

  try {
    const tenant = await resolveTenant(shop);
    if (!tenant) return;

    // Update chunk_metadata for the affected product's chunks
    await db.query(
      `UPDATE embeddings
       SET chunk_metadata = chunk_metadata || $1::jsonb
       WHERE tenant_id = $2
         AND chunk_metadata->>'inventory_item_id' = $3`,
      [
        JSON.stringify({ stock_updated_at: new Date().toISOString() }),
        tenant.id,
        String(inventory_item_id),
      ]
    );
  } catch (err) {
    console.error('[webhook/inventory]', err);
  }
});

// ── GDPR: customers/data_request ─────────────────────────
// Shopify sends this when a customer requests their data.
// Required for all public apps. We must respond 200 immediately.
// No personal data is stored beyond session IDs (UUIDs), so we log it.
webhooksRouter.post('/gdpr/customers_data_request', async (req, res) => {
  res.status(200).end();
  const shop = req.headers['x-shopify-shop-domain'] as string;
  const { customer, orders_requested } = req.body as {
    customer: { id: number; email: string };
    orders_requested: number[];
  };
  console.log(`[gdpr/data_request] shop=${shop} customer=${customer?.id} orders=${orders_requested?.length ?? 0}`);
  // VarChatBot stores: session UUIDs (no email), chat messages (no PII beyond content).
  // If needed, export chat_history rows where session matched customer order IDs.
});

// ── GDPR: customers/redact ───────────────────────────────
// Shopify sends this 10 days after a customer requests deletion.
// Delete all chat history tied to this shop (we have no per-customer linkage).
webhooksRouter.post('/gdpr/customers_redact', async (req, res) => {
  res.status(200).end();
  const shop = req.headers['x-shopify-shop-domain'] as string;
  const { customer } = req.body as { customer: { id: number } };
  console.log(`[gdpr/customers_redact] shop=${shop} customer=${customer?.id}`);

  try {
    const tenant = await resolveTenant(shop);
    if (!tenant) return;

    // We don't store customer IDs — no targeted deletion possible.
    // Log the request to satisfy audit requirements.
    console.log(`[gdpr/customers_redact] tenant=${tenant.id}: no customer-linked records to delete`);
  } catch (err) {
    console.error('[gdpr/customers_redact]', err);
  }
});

// ── GDPR: shop/redact ────────────────────────────────────
// Shopify sends this 48 hours after app/uninstalled (churned status).
// Permanently delete all tenant data.
webhooksRouter.post('/gdpr/shop_redact', async (req, res) => {
  res.status(200).end();
  const shop = req.headers['x-shopify-shop-domain'] as string;

  try {
    // Hard-delete tenant and all cascade-related data (ON DELETE CASCADE in schema)
    const { rowCount } = await db.query(
      `DELETE FROM tenants WHERE shop_domain = $1 AND status = 'churned'`,
      [shop]
    );
    console.log(`[gdpr/shop_redact] Deleted tenant data for ${shop} (rows=${rowCount})`);
  } catch (err) {
    console.error('[gdpr/shop_redact]', err);
  }
});
