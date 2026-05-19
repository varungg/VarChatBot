import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';
import crypto from 'crypto';
import { createApp } from '../../src/app';
import { db } from '@chatbot/db';

jest.mock('@chatbot/db');

// Prevent bull-board and Redis from loading during tests
jest.mock('../../src/routes/admin', () => {
  const { Router } = require('express');
  return { adminRouter: Router() };
});

jest.mock('../../src/lib/ingestionQueue', () => ({
  ingestionQueue: { add: jest.fn().mockResolvedValue({ id: 'job-1' }) },
}));

const mockDb = db as jest.Mocked<typeof db>;

const APP_SECRET = 'test-webhook-secret';

/** Sign a payload the same way Shopify does. */
function shopifyHmac(body: string): string {
  return crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64');
}

describe('Shopify Webhooks', () => {
  const app = createApp();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SHOPIFY_APP_SECRET = APP_SECRET;
  });

  // ── HMAC verification ──────────────────────────────────

  it('rejects requests without HMAC header', async () => {
    const res = await request(app)
      .post('/api/webhooks/products')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .send({ id: 1 });

    expect(res.status).toBe(401);
  });

  it('rejects requests with invalid HMAC (length mismatch)', async () => {
    // Short string — length guard must catch this and return 403, not throw
    const res = await request(app)
      .post('/api/webhooks/products')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', 'invalidsignature==')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ id: 1 }));

    expect(res.status).toBe(403);
  });

  it('rejects requests with wrong HMAC (correct length, wrong value)', async () => {
    // 44-char base64 string (same length as real SHA256 base64) but all-zero bytes
    const wrongHmac = Buffer.alloc(32, 0).toString('base64');
    const res = await request(app)
      .post('/api/webhooks/products')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', wrongHmac)
      .set('content-type', 'application/json')
      .send(JSON.stringify({ id: 1 }));

    expect(res.status).toBe(403);
  });

  // ── products/create + products/update ─────────────────

  it('ACKs products webhook with 200', async () => {
    const body = JSON.stringify({ id: 123, title: 'New Product' });
    const hmac = shopifyHmac(body);

    mockDb.query
      .mockResolvedValueOnce({ rows: [{ id: 'tenant-1' }], rowCount: 1 } as any) // resolveTenant
      .mockResolvedValueOnce({ rows: [{ id: 'source-1' }], rowCount: 1 } as any); // find source

    const res = await request(app)
      .post('/api/webhooks/products')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    // Webhook must ACK immediately — async processing happens after
    expect(res.status).toBe(200);
  });

  it('does not queue job when tenant has no shopify_api source', async () => {
    const { ingestionQueue } = jest.requireMock('../../src/lib/ingestionQueue') as any;
    const body = JSON.stringify({ id: 123 });
    const hmac = shopifyHmac(body);

    mockDb.query
      .mockResolvedValueOnce({ rows: [{ id: 'tenant-1' }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any); // no active shopify_api source

    await request(app)
      .post('/api/webhooks/products')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    // Give async code a tick to settle
    await new Promise((r) => setImmediate(r));
    expect(ingestionQueue.add).not.toHaveBeenCalled();
  });

  // ── app/uninstalled ────────────────────────────────────

  it('marks tenant as churned on uninstall webhook', async () => {
    const body = JSON.stringify({ id: 1 });
    const hmac = shopifyHmac(body);

    mockDb.query.mockResolvedValue({ rows: [], rowCount: 1 } as any);

    const res = await request(app)
      .post('/api/webhooks/uninstall')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).toBe(200);

    await new Promise((r) => setImmediate(r));
    const updateCall = mockDb.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && (sql as string).includes('churned')
    );
    expect(updateCall).toBeDefined();
  });

  // ── GDPR mandatory webhooks ─────────────────────────────

  it('ACKs customers/data_request with 200', async () => {
    const body = JSON.stringify({
      customer: { id: 42, email: 'customer@example.com' },
      orders_requested: [1001, 1002],
    });
    const hmac = shopifyHmac(body);

    const res = await request(app)
      .post('/api/webhooks/gdpr/customers_data_request')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).toBe(200);
  });

  it('ACKs customers/redact with 200', async () => {
    const body = JSON.stringify({ customer: { id: 42 } });
    const hmac = shopifyHmac(body);

    mockDb.query.mockResolvedValueOnce({ rows: [{ id: 'tenant-1' }], rowCount: 1 } as any);

    const res = await request(app)
      .post('/api/webhooks/gdpr/customers_redact')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).toBe(200);
  });

  it('ACKs shop/redact and issues DELETE for churned tenant', async () => {
    const body = JSON.stringify({ shop_id: 1, shop_domain: 'test.myshopify.com' });
    const hmac = shopifyHmac(body);

    mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 1 } as any);

    const res = await request(app)
      .post('/api/webhooks/gdpr/shop_redact')
      .set('x-shopify-shop-domain', 'test.myshopify.com')
      .set('x-shopify-hmac-sha256', hmac)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).toBe(200);

    await new Promise((r) => setImmediate(r));
    const deleteCall = mockDb.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && (sql as string).includes('DELETE FROM tenants')
    );
    expect(deleteCall).toBeDefined();
  });
});
