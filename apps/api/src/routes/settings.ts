import { Router } from 'express';
import { z } from 'zod';
import { db } from '@chatbot/db';

export const settingsRouter = Router();

const BehaviorRuleSchema = z.object({
  trigger: z.string().min(1).max(200),
  action: z.string().min(1).max(500),
});

const FaqEntrySchema = z.object({
  question: z.string().min(1).max(500),
  answer: z.string().min(1).max(2000),
});

const SettingsSchema = z.object({
  persona: z.string().min(1).max(100).optional(),
  tone: z.enum(['friendly', 'professional', 'concise']).optional(),
  language: z.string().min(2).max(10).optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  greeting: z.string().max(500).optional(),
  escalationEmail: z.string().email().or(z.literal('')).optional(),

  // Agent training fields
  businessDescription: z.string().max(2000).optional(),
  productCategories: z.array(z.string().max(100)).max(30).optional(),
  customInstructions: z.string().max(5000).optional(),
  restrictedTopics: z.array(z.string().max(200)).max(20).optional(),
  fallbackResponse: z.string().max(1000).optional(),
  offerAlternatives: z.boolean().optional(),
  behaviorRules: z.array(BehaviorRuleSchema).max(20).optional(),
  faqs: z.array(FaqEntrySchema).max(50).optional(),
});

// ── GET /api/settings ─────────────────────────────────────
settingsRouter.get('/', async (req, res, next) => {
  try {
    const { rows: [tenant] } = await db.query(
      `SELECT settings FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );
    res.json({ success: true, data: tenant?.settings ?? {} });
  } catch (err) {
    next(err);
  }
});

// ── PATCH /api/settings ───────────────────────────────────
settingsRouter.patch('/', async (req, res, next) => {
  try {
    const parsed = SettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid settings', details: parsed.error.flatten() });
    }

    const { rows: [tenant] } = await db.query(
      `SELECT settings FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );

    const merged = { ...(tenant?.settings ?? {}), ...parsed.data };

    await db.query(
      `UPDATE tenants SET settings = $1, updated_at = NOW() WHERE id = $2`,
      [JSON.stringify(merged), req.tenant.id]
    );

    res.json({ success: true, data: merged });
  } catch (err) {
    next(err);
  }
});
