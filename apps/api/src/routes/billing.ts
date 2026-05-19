import { Router } from 'express';
import { db } from '@chatbot/db';
import { decrypt } from '@chatbot/shared';

export const billingRouter = Router();

const APP_URL = process.env.SHOPIFY_APP_URL!;
const SHOPIFY_API_VERSION = '2024-04';

const PLANS = {
  starter: {
    name: 'VarChatBot Starter',
    price: '9.00',
    trialDays: 14,
    features: '1,000 queries/mo · 3 knowledge sources',
  },
  pro: {
    name: 'VarChatBot Pro',
    price: '49.00',
    trialDays: 14,
    features: '20,000 queries/mo · 20 knowledge sources',
  },
  enterprise: {
    name: 'VarChatBot Enterprise',
    price: '199.00',
    trialDays: 0,
    features: 'Unlimited queries · Unlimited sources',
  },
} as const;

type PlanName = keyof typeof PLANS;

// ── GET /api/billing/plans ────────────────────────────────
// Returns available plans and current subscription info
billingRouter.get('/plans', async (req, res, next) => {
  try {
    const { rows: [tenant] } = await db.query(
      `SELECT plan, monthly_query_count, settings FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );

    res.json({
      success: true,
      data: {
        currentPlan: tenant.plan,
        monthlyQueryCount: tenant.monthly_query_count,
        plans: Object.entries(PLANS).map(([key, plan]) => ({
          id: key,
          ...plan,
          current: key === tenant.plan,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/billing/subscribe ───────────────────────────
// Creates a Shopify recurring charge and returns the confirmation URL.
// Merchant must visit the URL to approve the charge.
billingRouter.post('/subscribe', async (req, res, next) => {
  try {
    const { plan } = req.body as { plan: string };

    if (!plan || !(plan in PLANS)) {
      return res.status(400).json({ error: 'Invalid plan', valid: Object.keys(PLANS) });
    }

    const planConfig = PLANS[plan as PlanName];

    // Fetch the merchant's access token (encrypted at rest)
    const { rows: [tenant] } = await db.query(
      `SELECT shop_domain, access_token FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );

    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const accessToken = decrypt(tenant.access_token as string);

    // Create a RecurringApplicationCharge in Shopify
    const response = await fetch(
      `https://${tenant.shop_domain}/admin/api/${SHOPIFY_API_VERSION}/recurring_application_charges.json`,
      {
        method: 'POST',
        headers: {
          'X-Shopify-Access-Token': accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recurring_application_charge: {
            name: planConfig.name,
            price: planConfig.price,
            return_url: `${APP_URL}/api/billing/callback?plan=${plan}&shop=${tenant.shop_domain}`,
            trial_days: planConfig.trialDays,
            test: process.env.NODE_ENV !== 'production',
          },
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );

    if (!response.ok) {
      const body = await response.text();
      console.error('[billing/subscribe] Shopify error:', body.slice(0, 500));
      return res.status(502).json({ error: 'Failed to create Shopify charge' });
    }

    const { recurring_application_charge } = await response.json() as {
      recurring_application_charge: { confirmation_url: string; id: number };
    };

    res.json({
      success: true,
      data: {
        confirmationUrl: recurring_application_charge.confirmation_url,
        chargeId: recurring_application_charge.id,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/billing/callback ─────────────────────────────
// Shopify redirects here after merchant approves/declines the charge.
// Registered as a PUBLIC route in app.ts (no tenantMiddleware) because
// Shopify redirects the merchant browser here with no app auth context.
export async function billingCallbackHandler(req: import('express').Request, res: import('express').Response) {
  const { shop, plan, charge_id } = req.query as Record<string, string>;

  if (!shop || !plan || !charge_id) {
    return res.status(400).send('Missing parameters');
  }

  try {
    // Fetch the tenant to get access token
    const { rows: [tenant] } = await db.query(
      `SELECT id, access_token FROM tenants WHERE shop_domain = $1 AND status = 'active'`,
      [shop]
    );

    if (!tenant) {
      return res.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard?error=tenant_not_found`);
    }

    const accessToken = decrypt(tenant.access_token as string);

    // Verify the charge status with Shopify
    const response = await fetch(
      `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/recurring_application_charges/${charge_id}.json`,
      {
        headers: { 'X-Shopify-Access-Token': accessToken },
        signal: AbortSignal.timeout(10_000),
      }
    );

    if (!response.ok) {
      return res.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard?error=charge_verification_failed`);
    }

    const { recurring_application_charge } = await response.json() as {
      recurring_application_charge: { status: string };
    };

    if (recurring_application_charge.status === 'accepted') {
      // Activate the charge
      await fetch(
        `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/recurring_application_charges/${charge_id}/activate.json`,
        {
          method: 'POST',
          headers: {
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(10_000),
        }
      );

      // Update tenant plan + reset monthly query count
      await db.query(
        `UPDATE tenants SET plan = $1, monthly_query_count = 0, updated_at = NOW() WHERE id = $2`,
        [plan, tenant.id]
      );

      console.log(`[billing/callback] Tenant ${tenant.id} upgraded to ${plan}`);
      return res.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard/settings?plan_updated=true`);
    }

    // Declined or cancelled
    return res.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard/settings?plan_declined=true`);
  } catch (err) {
    console.error('[billing/callback]', err);
    return res.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard?error=billing_callback_failed`);
  }
}
