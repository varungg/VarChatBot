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

// Mock RagOrchestrator so tests don't call real AI APIs
jest.mock('../../src/services/ragOrchestrator', () => ({
  RagOrchestrator: jest.fn().mockImplementation(() => ({
    chat: jest.fn().mockResolvedValue({
      response: 'Test response',
      sources: [],
      grounded: false,
      tokensUsed: 10,
      responseTimeMs: 50,
    }),
    chatStream: jest.fn().mockImplementation(async function* () {
      yield 'data: {"type":"sources","sources":[],"grounded":false,"products":[]}\n\n';
      yield 'data: {"type":"delta","text":"Hello"}\n\n';
      yield 'data: {"type":"done","tokensUsed":5}\n\n';
    }),
  })),
}));

const mockDb = db as jest.Mocked<typeof db>;

const MOCK_TENANT = {
  id: 'tenant-uuid-0001',
  shop_domain: 'test-store.myshopify.com',
  plan: 'pro',
  status: 'active',
  settings: { tone: 'friendly', language: 'en', persona: 'Assistant', primaryColor: '#000', greeting: 'Hi' },
  webhook_secret: 'secret-abc',
  monthly_query_count: 0,
};

// Tenant at quota limit (starter plan = 1,000 queries/mo)
const MOCK_TENANT_OVER_QUOTA = {
  ...MOCK_TENANT,
  plan: 'starter',
  monthly_query_count: 1_000, // exactly at limit
};

describe('POST /api/chat', () => {
  const app = createApp();

  beforeEach(() => {
    jest.clearAllMocks();
    // Default: both the tenant lookup AND the quota check return MOCK_TENANT
    mockDb.query.mockResolvedValue({ rows: [MOCK_TENANT], rowCount: 1 } as any);
  });

  it('returns 401 without tenant context', async () => {
    const res = await request(app)
      .post('/api/chat')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', message: 'hello' });

    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid sessionId', async () => {
    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'not-a-uuid', message: 'hello' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for empty message', async () => {
    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', message: '' });

    expect(res.status).toBe(400);
  });

  it('returns 400 for message exceeding 2000 chars', async () => {
    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', message: 'x'.repeat(2001) });

    expect(res.status).toBe(400);
  });

  it('returns AI response for valid request', async () => {
    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', message: 'What products do you have?' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.response).toBeDefined();
  });

  it('returns 429 when monthly quota is exceeded', async () => {
    // call 1: tenant lookup (tenantMiddleware)
    // call 2: quota check — returns over-quota tenant
    mockDb.query
      .mockResolvedValueOnce({ rows: [MOCK_TENANT_OVER_QUOTA], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [MOCK_TENANT_OVER_QUOTA], rowCount: 1 } as any);

    const res = await request(app)
      .post('/api/chat')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ sessionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', message: 'hello' });

    expect(res.status).toBe(429);
    expect(res.body.code).toBe('QUOTA_EXCEEDED');
    expect(res.body.limit).toBe(1_000);
  });
});

describe('POST /api/chat/feedback', () => {
  const app = createApp();

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb.query.mockResolvedValue({ rows: [MOCK_TENANT], rowCount: 1 } as any);
  });

  it('returns 400 for invalid feedback value', async () => {
    const res = await request(app)
      .post('/api/chat/feedback')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ messageId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', feedback: 'meh' });

    expect(res.status).toBe(400);
  });

  it('returns 404 when message not found', async () => {
    // call 1: tenant lookup, call 2: feedback UPDATE (rowCount 0 = not found)
    mockDb.query
      .mockResolvedValueOnce({ rows: [MOCK_TENANT], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const res = await request(app)
      .post('/api/chat/feedback')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ messageId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', feedback: 'up' });

    expect(res.status).toBe(404);
  });

  it('records positive feedback', async () => {
    mockDb.query
      .mockResolvedValueOnce({ rows: [MOCK_TENANT], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 } as any);

    const res = await request(app)
      .post('/api/chat/feedback')
      .set('x-shopify-shop-domain', 'test-store.myshopify.com')
      .send({ messageId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', feedback: 'up' });

    expect(res.status).toBe(200);
    expect(res.body.data.feedback).toBe('up');
  });
});
