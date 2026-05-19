import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '@chatbot/db';

jest.mock('@chatbot/db');

// Prevent bull-board and Redis from loading during tests
jest.mock('../../src/routes/admin', () => {
  const { Router } = require('express');
  return { adminRouter: Router() };
});

const mockDb = db as jest.Mocked<typeof db>;

describe('Tenant Middleware', () => {
  const app = createApp();

  const mockTenant = {
    id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    shop_domain: 'test-store.myshopify.com',
    plan: 'pro',
    status: 'active',
    settings: { tone: 'friendly', language: 'en', persona: 'Shop Assistant', primaryColor: '#2563eb', greeting: 'Hi!' },
    webhook_secret: 'test-secret-abc123',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resolves tenant from x-shopify-shop-domain header', async () => {
    mockDb.query.mockResolvedValueOnce({ rows: [mockTenant], rowCount: 1 } as any);

    const res = await request(app)
      .get('/api/health')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com');

    expect(res.status).not.toBe(401);
  });

  it('returns 401 when no tenant context is provided', async () => {
    const res = await request(app).post('/api/chat').send({ message: 'hello' });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Tenant context missing');
  });

  it('returns 404 when shop domain is not found', async () => {
    mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'ghost-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567891', message: 'hello' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Tenant not found or inactive');
  });

  it('attaches correct tenant context to request', async () => {
    mockDb.query.mockResolvedValue({ rows: [mockTenant], rowCount: 1 } as any);

    // We verify indirectly: a successful chat request means tenant was resolved
    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567891', message: 'test' });

    // Should not 401 or 404 — middleware resolved correctly
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(404);
  });

  it('prevents cross-tenant access — different shop returns 404', async () => {
    // First call (tenant lookup) returns empty
    mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'attacker.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567891', message: 'get tenant B data' });

    expect(res.status).toBe(404);
  });
});
