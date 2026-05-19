import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { ingestionQueue } from '../lib/ingestionQueue.js';

// ── HTTP basic-auth guard ─────────────────────────────────
const ADMIN_USER = process.env.BULL_BOARD_USER ?? 'admin';
const ADMIN_PASS = process.env.BULL_BOARD_PASS ?? '';

function basicAuth(req: Request, res: Response, next: NextFunction) {
  if (!ADMIN_PASS) {
    // No password set — block access in production, allow in dev
    if (process.env.NODE_ENV === 'production') {
      return res.status(503).send('Bull-board is disabled: set BULL_BOARD_PASS to enable it.');
    }
    return next();
  }

  const authHeader = req.headers.authorization ?? '';
  const b64 = authHeader.replace(/^Basic\s+/i, '');
  const [user, pass] = Buffer.from(b64, 'base64').toString().split(':');

  // Use timing-safe comparison to prevent timing attacks
  const userBuf = Buffer.from(user ?? '');
  const expectedUserBuf = Buffer.from(ADMIN_USER);
  const passBuf = Buffer.from(pass ?? '');
  const expectedPassBuf = Buffer.from(ADMIN_PASS);

  const userMatch = userBuf.length === expectedUserBuf.length && crypto.timingSafeEqual(userBuf, expectedUserBuf);
  const passMatch = passBuf.length === expectedPassBuf.length && crypto.timingSafeEqual(passBuf, expectedPassBuf);

  if (userMatch && passMatch) return next();

  res.set('WWW-Authenticate', 'Basic realm="VarChatBot Admin"');
  res.status(401).send('Unauthorized');
}

// ── Bull Board setup ──────────────────────────────────────
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

createBullBoard({
  queues: [new BullMQAdapter(ingestionQueue)],
  serverAdapter,
});

export const adminRouter = Router();
adminRouter.use('/', basicAuth, serverAdapter.getRouter());
