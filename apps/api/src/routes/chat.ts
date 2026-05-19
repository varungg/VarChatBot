import { Router } from 'express';
import { z } from 'zod';
import { db } from '@chatbot/db';
import { PLAN_LIMITS } from '@chatbot/shared';
import { RagOrchestrator } from '../services/ragOrchestrator.js';
import { chatRateLimiter } from '../middleware/rateLimiter.js';
import { AppError } from '../middleware/errorHandler.js';

export const chatRouter = Router();

// ── Plan quota middleware ─────────────────────────────────
// Checks monthly_query_count against PLAN_LIMITS before processing a chat.
// On success, increments the counter asynchronously after response is sent.
async function checkAndIncrementQuota(
  req: import('express').Request,
  res: import('express').Response,
  next: import('express').NextFunction
) {
  try {
    const { rows: [row] } = await db.query(
      `SELECT monthly_query_count, plan FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );

    const limit = PLAN_LIMITS[req.tenant.plan]?.monthlyQueries ?? 1_000;
    if (row && row.monthly_query_count >= limit) {
      return res.status(429).json({
        error: 'Monthly query limit reached. Please upgrade your plan.',
        code: 'QUOTA_EXCEEDED',
        limit,
        used: row.monthly_query_count,
      });
    }

    // Increment after response is committed so failures don't double-count
    res.on('finish', () => {
      if (res.statusCode < 400) {
        db.query(
          `UPDATE tenants SET monthly_query_count = monthly_query_count + 1 WHERE id = $1`,
          [req.tenant.id]
        ).catch((err) => console.error('[quota] Failed to increment monthly_query_count:', err));
      }
    });

    next();
  } catch (err) {
    next(err);
  }
}

// ── Input validation ─────────────────────────────────────
const ChatRequestSchema = z.object({
  sessionId: z.string().uuid(),
  message: z.string().min(1).max(2000).trim(),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })).max(20).optional().default([]),
  stream: z.boolean().optional().default(false),
});

const FeedbackSchema = z.object({
  messageId: z.string().uuid(),
  feedback: z.enum(['up', 'down']),
});

// ── POST /api/chat ─────────────────────────────────────────
chatRouter.post('/', chatRateLimiter, checkAndIncrementQuota, async (req, res, next) => {
  try {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
    }

    const { sessionId, message, history, stream } = parsed.data;
    const orchestrator = new RagOrchestrator(req.tenant);

    // ── SSE streaming mode ────────────────────────────────
    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no'); // Disable Nginx buffering

      // Keep-alive ping every 15s
      const keepAlive = setInterval(() => {
        res.write(': ping\n\n');
      }, 15_000);

      try {
        for await (const chunk of orchestrator.chatStream({
          sessionId,
          userMessage: message,
          conversationHistory: history,
        })) {
          res.write(chunk);
        }
      } finally {
        clearInterval(keepAlive);
        res.end();
      }
      return;
    }

    // ── Standard JSON response mode ───────────────────────
    const result = await orchestrator.chat({
      sessionId,
      userMessage: message,
      conversationHistory: history,
    });

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/chat/feedback ────────────────────────────────
chatRouter.post('/feedback', async (req, res, next) => {
  try {
    const parsed = FeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'Invalid feedback data');
    }

    const { messageId, feedback } = parsed.data;
    const feedbackValue = feedback === 'up' ? 1 : -1;

    const { rowCount } = await db.query(
      `UPDATE chat_history
       SET feedback = $1
       WHERE id = $2 AND tenant_id = $3 AND role = 'assistant'`,
      [feedbackValue, messageId, req.tenant.id]
    );

    if (rowCount === 0) {
      throw new AppError(404, 'Message not found');
    }

    res.json({ success: true, data: { feedback } });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/chat/sessions/:sessionId ─────────────────────
chatRouter.get('/sessions/:sessionId', async (req, res, next) => {
  try {
    const { sessionId } = req.params;

    const { rows } = await db.query(
      `SELECT id, session_id AS "sessionId", role, content,
              source_chunk_ids AS "sourceChunkIds",
              tokens_used AS "tokensUsed", feedback, created_at AS "createdAt"
       FROM chat_history
       WHERE tenant_id = $1 AND session_id = $2
       ORDER BY created_at ASC`,
      [req.tenant.id, sessionId]
    );

    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});
