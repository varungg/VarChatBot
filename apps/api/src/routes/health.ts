import { Router } from 'express';
import { db } from '@chatbot/db';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const services: Record<string, string> = {};

  // ── Database ──
  try {
    await db.query('SELECT 1');
    services.database = 'ok';
  } catch {
    services.database = 'error';
  }

  // ── LLM (Gemini or Ollama) ──
  const geminiKey = process.env.GOOGLE_AI_API_KEY;
  const ollamaUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';

  if (geminiKey) {
    services.llm = 'ok (gemini)';
  } else {
    try {
      const ollamaRes = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
      services.llm = ollamaRes.ok ? 'ok (ollama)' : 'error';
    } catch {
      services.llm = 'error (no GOOGLE_AI_API_KEY and ollama unreachable)';
    }
  }

  const allOk = Object.values(services).every((s) => s.startsWith('ok'));

  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version ?? '1.0.0',
    services,
  });
});
