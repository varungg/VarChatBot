import type { Request, Response, NextFunction } from 'express';
import { db } from '@chatbot/db';
import type { TenantContext } from '@chatbot/shared';
import { verifyHmac } from '@chatbot/shared';

// Augment Express Request type
declare global {
  namespace Express {
    interface Request {
      tenant: TenantContext;
      rawBody?: Buffer;
    }
  }
}

/**
 * Tenant Middleware
 *
 * Single Responsibility: Resolves and validates tenant identity.
 * Supports two identification strategies:
 *   1. Shopify embedded app — x-shopify-shop-domain header or ?shop= query
 *   2. Storefront widget — origin/referer header (with optional HMAC verification)
 *
 * Attaches `req.tenant` with only the fields downstream services need.
 * Never leaks access_token or webhook_secret to downstream code.
 */
export async function tenantMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    // ── Strategy 1: Shopify embedded app ─────────────────
    const shopDomain =
      (req.headers['x-shopify-shop-domain'] as string) ?? req.query.shop as string;

    // ── Strategy 2: Storefront widget ────────────────────
    const origin = (req.headers['origin'] ?? req.headers['referer']) as string | undefined;

    if (!shopDomain && !origin) {
      return res.status(401).json({ error: 'Tenant context missing' });
    }

    let tenantRow: Record<string, unknown> | undefined;

    if (shopDomain) {
      const { rows } = await db.query(
        `SELECT id, shop_domain, plan, status, settings, webhook_secret
         FROM tenants
         WHERE shop_domain = $1 AND status = 'active'`,
        [shopDomain]
      );
      tenantRow = rows[0];
    } else if (origin) {
      let hostname: string;
      try {
        hostname = new URL(origin).hostname;
      } catch {
        return res.status(400).json({ error: 'Invalid origin header' });
      }

      const { rows } = await db.query(
        `SELECT id, shop_domain, plan, status, settings, webhook_secret
         FROM tenants
         WHERE widget_origin = $1 AND status = 'active'`,
        [hostname]
      );
      tenantRow = rows[0];
    }

    if (!tenantRow) {
      return res.status(404).json({ error: 'Tenant not found or inactive' });
    }

    // ── HMAC widget signature validation ─────────────────
    const widgetSig = req.headers['x-widget-signature'] as string | undefined;
    if (origin && widgetSig && req.rawBody) {
      const valid = verifyHmac(
        widgetSig,
        tenantRow.webhook_secret as string,
        req.rawBody.toString('utf8')
      );
      if (!valid) {
        return res.status(403).json({ error: 'Invalid widget signature' });
      }
    }

    // ── Attach lean context — never expose secrets ────────
    req.tenant = {
      id: tenantRow.id as string,
      shopDomain: tenantRow.shop_domain as string,
      plan: tenantRow.plan as TenantContext['plan'],
      settings: tenantRow.settings as TenantContext['settings'],
    };

    next();
  } catch (err) {
    console.error('[tenantMiddleware]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}
