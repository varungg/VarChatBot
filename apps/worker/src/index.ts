import 'dotenv/config';
import { Worker, Queue, QueueEvents } from 'bullmq';
import IORedis from 'ioredis';
import { db } from '@chatbot/db';
import { processIngestionJob } from './processors/embeddingProcessor.js';
import type { IngestionJobData } from './processors/embeddingProcessor.js';

const redisOpts = { maxRetriesPerRequest: null as null };
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

// BullMQ requires separate connections for Worker and QueueEvents
const workerConnection = new IORedis(redisUrl, redisOpts);
const eventsConnection = new IORedis(redisUrl, redisOpts);
const schedulerConnection = new IORedis(redisUrl, redisOpts);

const worker = new Worker<IngestionJobData>(
  'ingestion',
  async (job) => {
    console.log(`[worker] 🔄 Processing job ${job.id} — source: ${job.data.knowledgeSourceId}`);
    await processIngestionJob(job);
  },
  {
    connection: workerConnection,
    concurrency: 3, // Process up to 3 sources simultaneously
    limiter: {
      max: 10,
      duration: 1000, // Max 10 jobs/second (respect OpenAI rate limits)
    },
  }
);

// ── Event logging ─────────────────────────────────────────
worker.on('completed', (job) => {
  console.log(`[worker] ✅ Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[worker] ❌ Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
});

worker.on('progress', (job, progress) => {
  console.log(`[worker] ⏳ Job ${job.id} progress: ${progress}%`);
});

// ── Queue events (for dashboard polling) ─────────────────
const queueEvents = new QueueEvents('ingestion', { connection: eventsConnection });

queueEvents.on('waiting', ({ jobId }) => {
  console.log(`[worker] 📥 Job ${jobId} waiting`);
});

// ── Monthly quota reset (runs 1st of each month at midnight UTC) ──
const maintenanceQueue = new Queue('maintenance', { connection: schedulerConnection });

const quotaResetWorker = new Worker(
  'maintenance',
  async (job) => {
    if (job.name === 'reset-monthly-quotas') {
      const result = await db.query(
        `UPDATE tenants SET monthly_query_count = 0, updated_at = NOW() WHERE status = 'active'`
      );
      console.log(`[maintenance] Reset monthly_query_count for ${result.rowCount} tenants`);
    }
  },
  { connection: new IORedis(redisUrl, redisOpts), concurrency: 1 }
);

// Schedule: repeat at midnight UTC on the 1st of every month
maintenanceQueue.upsertJobScheduler(
  'monthly-quota-reset',
  { pattern: '0 0 1 * *' },
  { name: 'reset-monthly-quotas' }
).then(() => console.log('[worker] Scheduled monthly quota reset'));

quotaResetWorker.on('completed', (job) => {
  console.log(`[maintenance] Job ${job.name} completed`);
});

quotaResetWorker.on('failed', (job, err) => {
  console.error(`[maintenance] Job ${job?.name} failed:`, err.message);
});

// ── Graceful shutdown ─────────────────────────────────────
const shutdown = async (signal: string) => {
  console.log(`[worker] ${signal} — draining queue...`);
  await worker.close();
  await quotaResetWorker.close();
  workerConnection.disconnect();
  eventsConnection.disconnect();
  schedulerConnection.disconnect();
  console.log('[worker] Shutdown complete');
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

console.log('[worker] 🚀 Ingestion worker started');
