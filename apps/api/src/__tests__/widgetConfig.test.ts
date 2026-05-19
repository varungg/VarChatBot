import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '@chatbot/db';

jest.mock('@chatbot/db');

jest.mock('../../src/routes/admin', () => {
  const { Router } = require('express');
  return { adminRouter: Router() };
});

const mockDb = db as jest.Mocked<typeof db>;

describe('GET /api/widget-config', () => {
  const app = createApp();

  beforeEach(() => { jest.clearAllMocks(); });

  it('returns 400 when shop param is missing', async () => {
    const res = await request(app).get('/api/widget-config');
    expect(res.status).toBe(400);
  });

  it('returns default config when shop is not found', async () => {
    mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const res = await request(app)
      .get('/api/widget-config?shop=ghost.myshopify.com');

    expect(res.status).toBe(200);
    expect(res.body.primaryColor).toBe('#2563eb');
    expect(res.body.botName).toBe('Customer Support');
    expect(res.body.orderTrackingEnabled).toBe(true);
  });

  it('returns tenant dashboard settings when shop is found', async () => {
    mockDb.query.mockResolvedValueOnce({
      rows: [{
        settings: {
          primaryColor: '#ff0000',
          persona: 'Aria',
          greeting: 'Welcome!',
          widgetPosition: 'bottom-left',
        },
      }],
      rowCount: 1,
    } as any);

    const res = await request(app)
      .get('/api/widget-config?shop=test.myshopify.com');

    expect(res.status).toBe(200);
    expect(res.body.primaryColor).toBe('#ff0000');
    expect(res.body.botName).toBe('Aria');
    expect(res.body.greeting).toBe('Welcome!');
    expect(res.body.position).toBe('bottom-left');
  });

  it('returns defaults if DB throws', async () => {
    mockDb.query.mockRejectedValueOnce(new Error('DB unavailable') as any);

    const res = await request(app)
      .get('/api/widget-config?shop=any.myshopify.com');

    // Should still return 200 with safe defaults — widget must always render
    expect(res.status).toBe(200);
    expect(res.body.primaryColor).toBe('#2563eb');
  });
});
