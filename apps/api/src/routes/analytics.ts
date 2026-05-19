import { Router } from 'express';
import { z } from 'zod';
import { db } from '@chatbot/db';
import type { AnalyticsSummary } from '@chatbot/shared';

export const analyticsRouter = Router();

const PeriodSchema = z.enum(['7d', '30d', '90d']).default('7d');

// ── GET /api/analytics ────────────────────────────────────
analyticsRouter.get('/', async (req, res, next) => {
  try {
    const period = PeriodSchema.parse(req.query.period);
    const days = parseInt(period.replace('d', ''));
    const tenantId = req.tenant.id;

    // Daily stats
    const { rows: daily } = await db.query(
      `SELECT
         day::TEXT,
         total_queries      AS "totalQueries",
         total_responses    AS "totalResponses",
         COALESCE(avg_response_ms, 0)::INT AS "avgResponseMs",
         total_tokens       AS "totalTokens",
         thumbs_up          AS "thumbsUp",
         thumbs_down        AS "thumbsDown"
       FROM v_daily_analytics
       WHERE tenant_id = $1
         AND day >= CURRENT_DATE - ($2 || ' days')::INTERVAL
       ORDER BY day DESC`,
      [tenantId, days]
    );

    // Aggregated summary
    const { rows: [summary] } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE role = 'user')                           AS "totalQueries",
         COUNT(*) FILTER (WHERE role = 'assistant' AND source_chunk_ids != '{}') AS "resolvedByAI",
         COALESCE(AVG(response_time_ms) FILTER (WHERE role = 'assistant'), 0)::INT AS "avgResponseMs",
         COUNT(*) FILTER (WHERE role = 'assistant' AND (source_chunk_ids = '{}' OR source_chunk_ids IS NULL)) AS "escalated"
       FROM chat_history
       WHERE tenant_id = $1
         AND created_at >= NOW() - ($2 || ' days')::INTERVAL`,
      [tenantId, days]
    );

    // Top questions
    const { rows: topQuestions } = await db.query(
      `SELECT
         content AS question,
         COUNT(*)::INT AS count
       FROM chat_history
       WHERE tenant_id = $1
         AND role = 'user'
         AND created_at >= NOW() - ($2 || ' days')::INTERVAL
       GROUP BY content
       ORDER BY count DESC
       LIMIT 10`,
      [tenantId, days]
    );

    const result: AnalyticsSummary = {
      period,
      totalQueries: parseInt(summary.totalQueries ?? 0),
      resolvedByAI: parseInt(summary.resolvedByAI ?? 0),
      avgResponseMs: parseInt(summary.avgResponseMs ?? 0),
      escalated: parseInt(summary.escalated ?? 0),
      daily: daily.map((d) => ({
        ...d,
        resolutionRate: d.totalQueries > 0
          ? ((d.totalResponses - 0) / d.totalQueries)
          : 0,
      })),
      topQuestions,
    };

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});
