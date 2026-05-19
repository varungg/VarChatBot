import { Router } from 'express';
import { db } from '@chatbot/db';

export const widgetConfigRouter = Router();

/**
 * GET /api/widget-config?shop=<shop_domain>
 *
 * Public endpoint — returns the tenant's dashboard settings for the widget.
 * Called by the Liquid block via an async fetch so Theme Editor settings
 * and dashboard settings stay in sync without requiring duplicate configuration.
 *
 * Only exposes UI/UX settings — never exposes access_token or webhook_secret.
 */
widgetConfigRouter.get('/', async (req, res) => {
  const shop = req.query.shop as string;

  if (!shop) {
    return res.status(400).json({ error: 'shop parameter required' });
  }

  try {
    const { rows: [tenant] } = await db.query(
      `SELECT settings FROM tenants WHERE shop_domain = $1 AND status = 'active'`,
      [shop]
    );

    if (!tenant) {
      // Return safe defaults rather than 404 — widget should still render
      return res.json({
        primaryColor: '#2563eb',
        botName: 'Customer Support',
        greeting: 'Hi! How can we help you today?',
        position: 'bottom-right',
        orderTrackingEnabled: true,
      });
    }

    const s = tenant.settings ?? {};
    res.json({
      primaryColor: s.primaryColor ?? '#2563eb',
      botName: s.persona ?? 'Customer Support',
      greeting: s.greeting ?? 'Hi! How can we help you today?',
      position: s.widgetPosition ?? 'bottom-right',
      orderTrackingEnabled: s.orderTrackingEnabled !== false,
    });
  } catch (err) {
    console.error('[widgetConfig]', err);
    // Never 500 the widget — return defaults
    res.json({
      primaryColor: '#2563eb',
      botName: 'Customer Support',
      greeting: 'Hi! How can we help you today?',
      position: 'bottom-right',
      orderTrackingEnabled: true,
    });
  }
});
