import 'dotenv/config';
import { createApp } from './app.js';
import { db } from '@chatbot/db';

const PORT = parseInt(process.env.API_PORT ?? '4000');

async function bootstrap() {
  // Verify DB connection before accepting traffic
  try {
    await db.query('SELECT 1');
    console.log('[API] ✅ Database connected');
  } catch (err) {
    console.error('[API] ❌ Database connection failed:', err);
    process.exit(1);
  }

  const app = createApp();
  app.set('trust proxy', 1); // Trust first proxy (ngrok / reverse proxy)

  const server = app.listen(PORT, () => {
    console.log(`[API] 🚀 Server running on port ${PORT} (${process.env.NODE_ENV})`);
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`[API] ${signal} received — shutting down gracefully`);
    server.close(async () => {
      await db.end();
      console.log('[API] 👋 Server closed');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap();
