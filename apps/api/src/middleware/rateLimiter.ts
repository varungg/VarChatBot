import rateLimit from 'express-rate-limit';
import type { Request, Response } from 'express';

const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? '60000');
const maxRequests = parseInt(process.env.RATE_LIMIT_MAX_REQUESTS ?? '60');

/**
 * Global rate limiter — apply to all routes.
 * Key: IP address. Fine-grained tenant limiting is in chatRouter.
 */
export const globalRateLimiter = rateLimit({
  windowMs,
  max: maxRequests * 3, // More lenient globally
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
});

/**
 * Chat-specific rate limiter — keyed by tenant_id for fair usage.
 */
export const chatRateLimiter = rateLimit({
  windowMs,
  max: maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    // Use tenant ID if available (set by tenantMiddleware)
    return req.tenant?.id ?? req.ip ?? 'anonymous';
  },
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      error: 'Chat rate limit exceeded. Please wait before sending more messages.',
      retryAfter: Math.ceil(windowMs / 1000),
    });
  },
});

/**
 * Search-specific rate limiter — more generous than chat (search is lighter)
 */
export const searchRateLimiter = rateLimit({
  windowMs,
  max: Math.ceil(maxRequests * 1.5),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    return req.tenant?.id ?? req.ip ?? 'anonymous';
  },
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      error: 'Search rate limit exceeded. Please wait before searching again.',
      retryAfter: Math.ceil(windowMs / 1000),
    });
  },
});
