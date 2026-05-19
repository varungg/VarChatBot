import { Router, Request, Response } from 'express';
import { db } from '@chatbot/db';
import { ShopifyApiService } from '../services/shopifyApiService.js';

export const shopifyRouter = Router();

/**
 * GET /api/shopify/status — Check if Shopify store is connected.
 * Never returns the actual access token.
 */
shopifyRouter.get('/status', async (req: Request, res: Response) => {
  try {
    const { rows } = await db.query(
      `SELECT shop_domain, access_token IS NOT NULL AS has_token
       FROM tenants WHERE id = $1`,
      [req.tenant.id],
    );

    if (!rows[0]) {
      return res.json({ data: { connected: false, shopDomain: null } });
    }

    res.json({
      data: {
        connected: !!rows[0].has_token,
        shopDomain: rows[0].shop_domain,
      },
    });
  } catch (err) {
    console.error('[shopify/status]', err);
    res.status(500).json({ error: 'Failed to check connection status' });
  }
});

/**
 * GET /api/shopify/test — Test the Shopify API connection by calling shop.json.
 * Returns shop name and domain if successful.
 */
shopifyRouter.get('/test', async (req: Request, res: Response) => {
  try {
    const service = await ShopifyApiService.fromTenantId(req.tenant.id);
    if (!service) {
      return res.json({
        data: { connected: false, error: 'No Shopify access token found. Please connect your store first.' },
      });
    }

    const result = await service.testConnection();
    res.json({ data: result });
  } catch (err: any) {
    console.error('[shopify/test]', err);
    res.json({
      data: { connected: false, error: err.message ?? 'Connection test failed' },
    });
  }
});

/**
 * POST /api/shopify/disconnect — Remove the Shopify access token.
 */
shopifyRouter.post('/disconnect', async (req: Request, res: Response) => {
  try {
    await db.query(
      `UPDATE tenants SET access_token = NULL WHERE id = $1`,
      [req.tenant.id],
    );
    res.json({ data: { disconnected: true } });
  } catch (err) {
    console.error('[shopify/disconnect]', err);
    res.status(500).json({ error: 'Failed to disconnect' });
  }
});

/**
 * GET /api/shopify/products — Live search products from Shopify API.
 */
shopifyRouter.get('/products', async (req: Request, res: Response) => {
  try {
    const service = await ShopifyApiService.fromTenantId(req.tenant.id);
    if (!service) {
      return res.status(400).json({ error: 'Shopify not connected' });
    }

    const query = (req.query.q as string) || '';
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 20);
    const products = await service.searchProducts(query, limit);
    res.json({ data: products });
  } catch (err: any) {
    console.error('[shopify/products]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/shopify/collections — List collections from Shopify API.
 */
shopifyRouter.get('/collections', async (req: Request, res: Response) => {
  try {
    const service = await ShopifyApiService.fromTenantId(req.tenant.id);
    if (!service) {
      return res.status(400).json({ error: 'Shopify not connected' });
    }

    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);
    const collections = await service.getCollections(limit);
    res.json({ data: collections });
  } catch (err: any) {
    console.error('[shopify/collections]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/shopify/shop — Get store info from Shopify API.
 */
shopifyRouter.get('/shop', async (req: Request, res: Response) => {
  try {
    const service = await ShopifyApiService.fromTenantId(req.tenant.id);
    if (!service) {
      return res.status(400).json({ error: 'Shopify not connected' });
    }

    const info = await service.getShopInfo();
    res.json({ data: info });
  } catch (err: any) {
    console.error('[shopify/shop]', err);
    res.status(500).json({ error: err.message });
  }
});
