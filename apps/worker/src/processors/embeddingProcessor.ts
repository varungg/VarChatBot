import { GoogleGenerativeAI } from '@google/generative-ai';
import { Ollama } from 'ollama';
import { db } from '@chatbot/db';
import { chunk as chunkArray, sleep } from '@chatbot/shared';
import type { RawChunk, EnrichedChunk, DetectedSchema } from '@chatbot/shared';
import type { Job } from 'bullmq';
import { parsePdf } from '../parsers/pdfParser.js';
import { parseExcel } from '../parsers/excelParser.js';
import { syncShopifyProducts } from '../parsers/shopifyParser.js';
import { scrapeWebsite } from '../parsers/urlParser.js';
import { detectSchema, extractAttributes } from '../services/schemaDetector.js';

// ── Embedding providers ───────────────────────────────────
const GOOGLE_AI_KEY = process.env.GOOGLE_AI_API_KEY ?? '';
const genAI = GOOGLE_AI_KEY ? new GoogleGenerativeAI(GOOGLE_AI_KEY) : null;
const GEMINI_EMBED_MODEL = process.env.GEMINI_EMBED_MODEL ?? 'text-embedding-004';

const ollama = new Ollama({ host: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' });
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text';

const EMBEDDING_BATCH_SIZE = parseInt(process.env.EMBEDDING_BATCH_SIZE ?? '50');

export interface IngestionJobData {
  tenantId: string;
  knowledgeSourceId: string;
  filePath?: string;
  fileBuffer?: string;
  fileMimetype?: string;
}

/**
 * Batch-embed texts — Gemini batchEmbedContents primary, Ollama fallback.
 */
async function embedBatch(texts: string[]): Promise<number[][]> {
  if (genAI) {
    try {
      const model = genAI.getGenerativeModel({ model: GEMINI_EMBED_MODEL });
      const requests = texts.map((t) => ({
        content: { parts: [{ text: t }], role: 'user' },
      }));
      const result = await model.batchEmbedContents({ requests });
      return result.embeddings.map((e) => e.values);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      console.warn('[worker] Gemini batch embed failed, falling back to Ollama:', msg.slice(0, 120));
    }
  }

  // Ollama fallback — accepts multiple inputs natively
  const result = await ollama.embed({ model: OLLAMA_EMBED_MODEL, input: texts });
  return result.embeddings;
}

/**
 * processIngestionJob
 *
 * Full pipeline: load -> parse -> chunk -> batch-embed -> upsert
 * Idempotent: DELETE old chunks before INSERT ensures clean re-sync.
 */
export async function processIngestionJob(job: Job<IngestionJobData>) {
  const { tenantId, knowledgeSourceId, filePath, fileBuffer } = job.data;

  const { rows: [source] } = await db.query(
    `SELECT id, name, source_type, file_path, config
     FROM knowledge_sources
     WHERE id = $1 AND tenant_id = $2`,
    [knowledgeSourceId, tenantId]
  );

  if (!source) throw new Error(`Knowledge source ${knowledgeSourceId} not found`);

  await db.query(
    `UPDATE knowledge_sources SET status = 'processing', updated_at = NOW() WHERE id = $1`,
    [knowledgeSourceId]
  );
  await db.query(
    `UPDATE ingestion_jobs SET status = 'processing', started_at = NOW()
     WHERE knowledge_source_id = $1 AND status = 'queued'`,
    [knowledgeSourceId]
  );

  try {
    // ── Step 1: Parse source into raw text chunks ─────────
    let rawChunks: RawChunk[] = [];
    const config = (source.config ?? {}) as Record<string, unknown>;

    switch (source.source_type) {
      case 'pdf': {
        const buffer = filePath
          ? await readFile(filePath)
          : fileBuffer
            ? Buffer.from(fileBuffer, 'base64')
            : await downloadFromLocal(source.file_path as string);
        rawChunks = await parsePdf(buffer);
        break;
      }

      case 'excel': {
        const buffer = filePath
          ? await readFile(filePath)
          : fileBuffer
            ? Buffer.from(fileBuffer, 'base64')
            : await downloadFromLocal(source.file_path as string);
        rawChunks = await parseExcel(buffer);
        break;
      }

      case 'shopify_api': {
        const { rows: [tenant] } = await db.query(
          `SELECT shop_domain, access_token FROM tenants WHERE id = $1`,
          [tenantId]
        );
        rawChunks = await syncShopifyProducts(
          tenant.shop_domain as string,
          tenant.access_token as string
        );
        break;
      }

      case 'url': {
        const url = config.url as string;
        if (!url) throw new Error('URL source missing "url" in config');
        rawChunks = await scrapeWebsite(url, {
          maxPages: (config.maxPages as number) ?? 50,
          maxDepth: (config.maxDepth as number) ?? 3,
          timeout: (config.timeout as number) ?? 10_000,
        });
        break;
      }

      case 'database': {
        // External database source — config must contain connectionString + query.
        // Runs the SQL query and converts each row into a text chunk for embedding.
        const { connectionString, query } = config as { connectionString?: string; query?: string };
        if (!connectionString || !query) {
          throw new Error('Database source missing "connectionString" and/or "query" in config');
        }
        try {
          const { Client } = await import('pg');
          const client = new Client({ connectionString });
          await client.connect();
          try {
            const result = await client.query(query);
            rawChunks = result.rows.map((row: Record<string, unknown>, idx: number) => ({
              text: Object.entries(row)
                .map(([k, v]) => `${k}: ${String(v)}`)
                .join('\n'),
              metadata: { row: idx },
            }));
          } finally {
            await client.end();
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(`Database source query failed: ${msg}`);
        }
        break;
      }

      default:
        throw new Error(`Unsupported source type: ${source.source_type}`);
    }

    if (rawChunks.length === 0) {
      throw new Error('No chunks extracted from source — check file content');
    }

    console.log(`[worker] Parsed ${rawChunks.length} chunks from ${source.name}`);
    await job.updateProgress(25);

    // ── Step 2: Batch embed with Gemini ──────────────────
    // Embeds up to EMBEDDING_BATCH_SIZE chunks per API call
    const allEmbeddings: { text: string; metadata: object; vector: number[] }[] = [];
    const batches = chunkArray(rawChunks, EMBEDDING_BATCH_SIZE);

    for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
      const batch = batches[batchIdx];
      console.log(`[worker] Embedding batch ${batchIdx + 1}/${batches.length} (${batch.length} chunks)`);

      const vectors = await embedBatch(batch.map((c) => c.text));

      for (let i = 0; i < batch.length; i++) {
        allEmbeddings.push({
          text: batch[i].text,
          metadata: batch[i].metadata,
          vector: vectors[i],
        });
      }

      // Report progress (25% -> 70%)
      const processed = batchIdx * EMBEDDING_BATCH_SIZE + batch.length;
      const pct = 25 + Math.round((processed / rawChunks.length) * 45);
      await job.updateProgress(pct);

      // Throttle between batches
      if (batchIdx < batches.length - 1) {
        await sleep(1500);
      }
    }

    await job.updateProgress(70);

    // ── Step 3: Extract structured data ──────────────────
    const structuredEntities: Array<{
      entity_type: string;
      entity_id: string;
      attributes: Record<string, unknown>;
      full_text: string;
      embedding_vec: number[];
    }> = [];

    let detectedSchema: DetectedSchema | null = null;
    const sampleChunks = rawChunks.slice(0, 5).map((c) => c.text);

    try {
      if (sampleChunks.length > 0) {
        detectedSchema = await detectSchema(sampleChunks);
        console.log(`[worker] Detected schema: ${detectedSchema.entityTypes.join(', ')}`);
      }
    } catch (err) {
      console.warn(`[worker] Schema detection failed, using basic extraction`, err);
    }

    for (let i = 0; i < rawChunks.length; i++) {
      const rawChunk = rawChunks[i] as EnrichedChunk;

      if (rawChunk.structuredData) {
        structuredEntities.push({
          entity_type: rawChunk.structuredData.entityType,
          entity_id: rawChunk.structuredData.entityId,
          attributes: rawChunk.structuredData.attributes,
          full_text: rawChunk.text,
          embedding_vec: allEmbeddings[i].vector,
        });
      } else if (detectedSchema) {
        try {
          const entityType = detectedSchema.entityTypes[0] || 'item';
          const extracted = await extractAttributes(rawChunk.text, detectedSchema, entityType);
          structuredEntities.push({
            entity_type: entityType,
            entity_id: extracted.entityId,
            attributes: extracted.attributes,
            full_text: rawChunk.text,
            embedding_vec: allEmbeddings[i].vector,
          });
        } catch {
          // Fall back to text-only
        }
      }
    }

    // ── Step 3a: Upsert structured data ──────────────────
    if (structuredEntities.length > 0) {
      await db.transaction(async (client) => {
        await client.query(
          `DELETE FROM structured_data WHERE knowledge_source_id = $1`,
          [knowledgeSourceId]
        );

        const entityTypes = structuredEntities.map((e) => e.entity_type);
        const entityIds = structuredEntities.map((e) => e.entity_id);
        const attributesJson = structuredEntities.map((e) => JSON.stringify(e.attributes));
        const fullTexts = structuredEntities.map((e) => e.full_text);
        const vectors = structuredEntities.map((e) => JSON.stringify(e.embedding_vec));

        await client.query(
          `INSERT INTO structured_data
             (tenant_id, knowledge_source_id, entity_type, entity_id, attributes, full_text_content, embedding)
           SELECT $1, $2, t, id, a::jsonb, ft, v::vector
           FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
             AS u(t, id, a, ft, v)`,
          [tenantId, knowledgeSourceId, entityTypes, entityIds, attributesJson, fullTexts, vectors]
        );
      });

      console.log(`[worker] Inserted ${structuredEntities.length} structured entities`);
    }

    // ── Step 3b: Upsert embeddings ──────────────────────
    await db.transaction(async (client) => {
      await client.query(
        `DELETE FROM embeddings WHERE knowledge_source_id = $1`,
        [knowledgeSourceId]
      );

      const texts = allEmbeddings.map((e) => e.text);
      const vectors = allEmbeddings.map((e) => JSON.stringify(e.vector));
      const metas = allEmbeddings.map((e) => JSON.stringify(e.metadata));

      await client.query(
        `INSERT INTO embeddings
           (tenant_id, knowledge_source_id, chunk_text, embedding, chunk_metadata)
         SELECT $1, $2, t, v::vector, m::jsonb
         FROM unnest($3::text[], $4::text[], $5::text[]) AS u(t, v, m)`,
        [tenantId, knowledgeSourceId, texts, vectors, metas]
      );
    });

    // ── Step 4: Mark source as active ────────────────────
    await db.query(
      `UPDATE knowledge_sources
       SET status = 'active',
           chunk_count = $1,
           last_synced_at = NOW(),
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [allEmbeddings.length, knowledgeSourceId]
    );

    await db.query(
      `UPDATE ingestion_jobs
       SET status = 'completed',
           progress = 100,
           chunks_processed = $1,
           completed_at = NOW()
       WHERE knowledge_source_id = $2 AND status = 'processing'`,
      [allEmbeddings.length, knowledgeSourceId]
    );

    await job.updateProgress(100);
    console.log(`[worker] Ingested ${allEmbeddings.length} chunks + ${structuredEntities.length} entities for ${source.name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    await db.query(
      `UPDATE knowledge_sources
       SET status = 'failed', error_message = $1, updated_at = NOW()
       WHERE id = $2`,
      [message, knowledgeSourceId]
    );

    await db.query(
      `UPDATE ingestion_jobs
       SET status = 'failed', error_message = $1
       WHERE knowledge_source_id = $2 AND status = 'processing'`,
      [message, knowledgeSourceId]
    );

    throw err;
  }
}

async function readFile(absolutePath: string): Promise<Buffer> {
  const { readFile: fsRead } = await import('fs/promises');
  return fsRead(absolutePath);
}

async function downloadFromLocal(dbFilePath: string): Promise<Buffer> {
  const { readFile: fsRead } = await import('fs/promises');
  const path = await import('path');

  if (path.isAbsolute(dbFilePath)) {
    return fsRead(dbFilePath);
  }

  // Legacy fallback: relative path stored from apps/api cwd
  const root = path.resolve(__dirname, '../../../../');
  const fullPath = path.resolve(root, 'apps/api', dbFilePath);
  return fsRead(fullPath);
}
