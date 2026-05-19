import { Router } from 'express';
import { db } from '@chatbot/db';

export const conversationsRouter = Router();

// ── GET /api/conversations ─────────────────────────────────
// Returns paginated list of unique sessions with their latest message
conversationsRouter.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string ?? '20'), 100);
    const offset = parseInt(req.query.offset as string ?? '0');
    const tenantId = req.tenant.id;

    const { rows } = await db.query(
      `SELECT
         ch.session_id            AS "sessionId",
         MAX(ch.created_at)       AS "lastMessageAt",
         COUNT(*) FILTER (WHERE ch.role = 'user')          AS "messageCount",
         MAX(ch.content) FILTER (WHERE ch.role = 'user')   AS "lastUserMessage",
         MAX(ch.content) FILTER (WHERE ch.role = 'assistant') AS "lastBotResponse",
         MAX(ch.feedback)                                   AS "feedback"
       FROM chat_history ch
       WHERE ch.tenant_id = $1
       GROUP BY ch.session_id
       ORDER BY MAX(ch.created_at) DESC
       LIMIT $2 OFFSET $3`,
      [tenantId, limit, offset]
    );

    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/conversations/:sessionId ─────────────────────
// Full message thread for one session
conversationsRouter.get('/:sessionId', async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const tenantId = req.tenant.id;

    const { rows } = await db.query(
      `SELECT
         id, role, content, tokens_used AS "tokensUsed",
         feedback, response_time_ms AS "responseTimeMs",
         created_at AS "createdAt"
       FROM chat_history
       WHERE tenant_id = $1 AND session_id = $2
       ORDER BY created_at ASC`,
      [tenantId, sessionId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// ── PATCH /api/conversations/:sessionId/feedback ──────────
// Submit thumbs up/down on a session
conversationsRouter.patch('/:sessionId/feedback', async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const { feedback } = req.body as { feedback: 1 | -1 };
    const tenantId = req.tenant.id;

    if (feedback !== 1 && feedback !== -1) {
      return res.status(400).json({ error: 'feedback must be 1 or -1' });
    }

    await db.query(
      `UPDATE chat_history
       SET feedback = $1
       WHERE tenant_id = $2 AND session_id = $3 AND role = 'assistant'`,
      [feedback, tenantId, sessionId]
    );

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
