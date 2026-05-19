import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

export const ingestionQueue = new Queue('ingestion', {
  connection,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 10_000, // 10s, 20s, 40s, 80s, 160s
    },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 500 },
  },
});
