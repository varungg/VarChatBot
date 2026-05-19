import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '@chatbot/db';
import { AppError } from '../middleware/errorHandler.js';
import { ingestionQueue } from '../lib/ingestionQueue.js';
import { join } from 'path';
import fs from 'fs';

export const sourcesRouter = Router();

// Uploads directory relative to process working directory (apps/api when running normally)
const UPLOADS_DIR = process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Multer: save to disk so the worker can re-read files on sync
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`),
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['application/pdf',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel', 'text/csv'];
    cb(null, allowed.includes(file.mimetype));
  },
});

const CreateSourceSchema = z.object({
  name: z.string().min(1).max(200),
  sourceType: z.enum(['pdf', 'excel', 'shopify_api', 'database', 'url']),
  config: z.record(z.unknown()).optional(),
});

// ── GET /api/sources ──────────────────────────────────────
sourcesRouter.get('/', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT id, name, source_type AS "sourceType", status,
              chunk_count AS "chunkCount", file_size_bytes AS "fileSizeBytes",
              error_message AS "errorMessage", last_synced_at AS "lastSyncedAt",
              created_at AS "createdAt"
       FROM knowledge_sources
       WHERE tenant_id = $1
       ORDER BY created_at DESC`,
      [req.tenant.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/sources (file upload OR URL) ───────────────
sourcesRouter.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const parsed = CreateSourceSchema.safeParse({
      ...req.body,
      config: req.body.config ? JSON.parse(req.body.config) : undefined,
    });
    if (!parsed.success) throw new AppError(400, 'Invalid source data');

    const { name, sourceType, config } = parsed.data;

    // Validate: file-based sources require a file, URL sources require a URL in config
    if (['pdf', 'excel'].includes(sourceType) && !req.file) {
      throw new AppError(400, 'File is required for PDF/Excel sources');
    }
    if (sourceType === 'url') {
      const url = config?.url as string | undefined;
      if (!url) throw new AppError(400, 'URL is required for website sources');
      try { new URL(url); } catch { throw new AppError(400, 'Invalid URL format'); }
    }

    // Check plan limits
    const { rows: [countRow] } = await db.query(
      `SELECT COUNT(*)::int AS count FROM knowledge_sources WHERE tenant_id = $1`,
      [req.tenant.id]
    );

    // Insert knowledge source record
    const { rows: [source] } = await db.query(
      `INSERT INTO knowledge_sources
         (tenant_id, name, source_type, file_path, file_size_bytes, config, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING id, name, source_type AS "sourceType", status, created_at AS "createdAt"`,
      [
        req.tenant.id,
        name,
        sourceType,
        req.file ? req.file.path : null,   // absolute disk path
        req.file?.size ?? null,
        config ? JSON.stringify(config) : null,
      ]
    );

    // Enqueue ingestion job — pass the saved file path so worker can read it
    const job = await ingestionQueue.add('ingest', {
      tenantId: req.tenant.id,
      knowledgeSourceId: source.id,
      filePath: req.file?.path,            // absolute path on disk
      fileMimetype: req.file?.mimetype,
    });

    // Track job in DB
    await db.query(
      `INSERT INTO ingestion_jobs (tenant_id, knowledge_source_id, bullmq_job_id, status)
       VALUES ($1, $2, $3, 'queued')`,
      [req.tenant.id, source.id, job.id]
    );

    res.status(201).json({ success: true, data: source });
  } catch (err: unknown) {
    // Unique constraint violation → name already exists for this tenant
    if ((err as NodeJS.ErrnoException & { code?: string }).code === '23505') {
      return next(new AppError(409, 'A source with this name already exists'));
    }
    next(err);
  }
});

// ── DELETE /api/sources/:id ───────────────────────────────
sourcesRouter.delete('/:id', async (req, res, next) => {
  try {
    const { rowCount } = await db.query(
      `DELETE FROM knowledge_sources WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenant.id]
    );

    if (rowCount === 0) throw new AppError(404, 'Source not found');

    res.json({ success: true, data: { deleted: req.params.id } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/sources/:id/sync ────────────────────────────
sourcesRouter.post('/:id/sync', async (req, res, next) => {
  try {
    const { rows: [source] } = await db.query(
      `SELECT id, source_type AS "sourceType", config
       FROM knowledge_sources WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenant.id]
    );
    if (!source) throw new AppError(404, 'Source not found');

    await db.query(
      `UPDATE knowledge_sources SET status = 'pending' WHERE id = $1`,
      [source.id]
    );

    await ingestionQueue.add('ingest', {
      tenantId: req.tenant.id,
      knowledgeSourceId: source.id,
    });

    res.json({ success: true, data: { queued: true } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/sources/:id/cancel ─────────────────────────
sourcesRouter.post('/:id/cancel', async (req, res, next) => {
  try {
    const { rows: [source] } = await db.query(
      `SELECT id, status FROM knowledge_sources WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenant.id]
    );
    if (!source) throw new AppError(404, 'Source not found');
    if (!['pending', 'processing'].includes(source.status)) {
      throw new AppError(400, `Cannot cancel source in "${source.status}" state`);
    }

    // Find and remove the BullMQ job
    const { rows: [jobRow] } = await db.query(
      `SELECT bullmq_job_id FROM ingestion_jobs
       WHERE knowledge_source_id = $1 AND status IN ('queued', 'processing')
       ORDER BY created_at DESC LIMIT 1`,
      [req.params.id]
    );
    if (jobRow?.bullmq_job_id) {
      const bullJob = await ingestionQueue.getJob(jobRow.bullmq_job_id);
      if (bullJob) {
        await bullJob.remove().catch(() => {});          // remove if queued
        await bullJob.moveToFailed(                      // mark failed if active
          new Error('Cancelled by user'), '', false
        ).catch(() => {});
      }
    }

    // Update DB records
    await db.query(
      `UPDATE knowledge_sources SET status = 'failed', error_message = 'Cancelled by user', updated_at = NOW() WHERE id = $1`,
      [req.params.id]
    );
    await db.query(
      `UPDATE ingestion_jobs SET status = 'failed', error_message = 'Cancelled by user'
       WHERE knowledge_source_id = $1 AND status IN ('queued', 'processing')`,
      [req.params.id]
    );

    res.json({ success: true, data: { cancelled: req.params.id } });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/sources/:id/status ───────────────────────────
sourcesRouter.get('/:id/status', async (req, res, next) => {
  try {
    const { rows: [job] } = await db.query(
      `SELECT j.status, j.progress, j.chunks_processed AS "chunksProcessed",
              j.error_message AS "errorMessage", j.started_at AS "startedAt",
              j.completed_at AS "completedAt"
       FROM ingestion_jobs j
       WHERE j.knowledge_source_id = $1 AND j.tenant_id = $2
       ORDER BY j.created_at DESC
       LIMIT 1`,
      [req.params.id, req.tenant.id]
    );

    res.json({ success: true, data: job ?? { status: 'unknown' } });
  } catch (err) {
    next(err);
  }
});
