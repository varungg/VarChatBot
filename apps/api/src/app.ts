import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import path from 'path';
import { db } from '@chatbot/db';

import { chatRouter } from './routes/chat.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { billingRouter, billingCallbackHandler } from './routes/billing.js';
import { searchRouter } from './routes/search.js';
import { sourcesRouter } from './routes/sources.js';
import { analyticsRouter } from './routes/analytics.js';
import { conversationsRouter } from './routes/conversations.js';
import { settingsRouter } from './routes/settings.js';
import { shopifyRouter } from './routes/shopify.js';
import { webhooksRouter } from './routes/webhooks.js';
import { healthRouter } from './routes/health.js';
import { widgetConfigRouter } from './routes/widgetConfig.js';
import { errorHandler } from './middleware/errorHandler.js';
import { tenantMiddleware } from './middleware/tenantMiddleware.js';
import { globalRateLimiter } from './middleware/rateLimiter.js';

// ── Allowed widget origins cache ──────────────────────────
// Refreshed every 5 minutes to pick up newly installed merchants without
// requiring a restart. Avoids a DB hit on every preflight request.
let _widgetOrigins = new Set<string>();
let _lastRefresh = 0;
const ORIGIN_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function getAllowedWidgetOrigins(): Promise<Set<string>> {
  if (Date.now() - _lastRefresh < ORIGIN_CACHE_TTL) return _widgetOrigins;
  try {
    const { rows } = await db.query(
      `SELECT widget_origin FROM tenants WHERE status = 'active' AND widget_origin IS NOT NULL`
    );
    _widgetOrigins = new Set(rows.map((r: any) => r.widget_origin as string));
    _lastRefresh = Date.now();
  } catch {
    // DB unavailable during startup — keep old cache
  }
  return _widgetOrigins;
}

export function createApp() {
  const app = express();

  // ── Security headers ──────────────────────────────────
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // Allow widget CDN
    })
  );

  // ── CORS ─────────────────────────────────────────────
  app.use(
    cors({
      origin: async (origin, callback) => {
        // No origin = server-to-server or same-origin — allow
        if (!origin) return callback(null, true);

        // Static allow-list: dashboard + Shopify admin/storefront
        const staticAllowed: Array<string | RegExp> = [
          ...(process.env.NEXT_PUBLIC_APP_URL ? [process.env.NEXT_PUBLIC_APP_URL] : []),
          /\.myshopify\.com$/,
          /\.shopify\.com$/,
        ];
        if (staticAllowed.some((p) =>
          typeof p === 'string' ? p === origin : p.test(origin)
        )) {
          return callback(null, true);
        }

        // Dynamic allow-list: custom storefront domains registered as widget_origin
        try {
          const hostname = new URL(origin).hostname;
          const allowedOrigins = await getAllowedWidgetOrigins();
          if (allowedOrigins.has(hostname)) {
            return callback(null, true);
          }
        } catch {
          // Malformed origin — fall through to deny
        }

        callback(new Error(`CORS: origin ${origin} not allowed`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    })
  );

  // ── Body parsing ─────────────────────────────────────
  // rawBody needed for Shopify HMAC webhook verification
  app.use(
    express.json({
      verify: (req: express.Request & { rawBody?: Buffer }, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));
  app.use(compression());

  // ── Logging ───────────────────────────────────────────
  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('combined'));
  }

  // ── Global rate limiter ───────────────────────────────
  app.use(globalRateLimiter);

  // ── Routes ────────────────────────────────────────────

  // Admin — Bull-board queue visibility (basic-auth protected)
  app.use('/admin/queues', adminRouter);

  // Public — no tenant context needed
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/widget-config', widgetConfigRouter);
  app.get('/api/billing/callback', billingCallbackHandler);

  // Serve embeddable widget and test page
  app.use('/widget.js', express.static(path.resolve(process.cwd(), 'public', 'widget.js')));
  app.use('/widget-test', express.static(path.resolve(process.cwd(), 'public', 'widget-test.html')));

  // Shopify webhooks — HMAC verified inside the route
  app.use('/api/webhooks', webhooksRouter);

  // Protected — requires tenant resolution
  app.use('/api/billing', tenantMiddleware, billingRouter);
  app.use('/api/chat', tenantMiddleware, chatRouter);
  app.use('/api/search', tenantMiddleware, searchRouter);
  app.use('/api/sources', tenantMiddleware, sourcesRouter);
  app.use('/api/analytics', tenantMiddleware, analyticsRouter);
  app.use('/api/conversations', tenantMiddleware, conversationsRouter);
  app.use('/api/settings', tenantMiddleware, settingsRouter);
  app.use('/api/shopify', tenantMiddleware, shopifyRouter);

  // ── Error handler (must be last) ─────────────────────
  app.use(errorHandler);

  return app;
}
