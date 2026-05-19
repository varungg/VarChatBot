import { Router } from 'express';
import { z } from 'zod';
import { VectorSearchService } from '../services/vectorSearchService.js';
import { searchRateLimiter } from '../middleware/rateLimiter.js';
import { AppError } from '../middleware/errorHandler.js';

export const searchRouter = Router();

const SearchRequestSchema = z.object({
  query: z.string().min(1).max(2000).trim(),
  limit: z.number().min(1).max(50).optional().default(10),
  threshold: z.number().min(0).max(1).optional(),
  sourceIds: z.array(z.string().uuid()).optional(),
});

// ── POST /api/search ────────────────────────────────────
searchRouter.post('/', searchRateLimiter, async (req, res, next) => {
  try {
    const parsed = SearchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
    }

    const { query, limit, threshold, sourceIds } = parsed.data;
    const searchService = new VectorSearchService(req.tenant.id);

    const results = await searchService.hybridSearch(query, {
      limit,
      threshold,
      sourceIds,
    });

    res.json({
      success: true,
      query,
      resultsCount: results.length,
      searchResults: results.map((r) => ({
        id: r.id,
        source: {
          id: r.knowledgeSourceId,
          name: r.sourceName,
          type: r.sourceType,
        },
        text: r.chunkText,
        score: r.similarityScore ?? r.fusionScore ?? 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/search/schema/:sourceId ────────────────────
searchRouter.get('/schema/:sourceId', async (req, res, next) => {
  try {
    const { sourceId } = req.params;

    const { rows: samples } = await (await import('@chatbot/db')).db.query(
      `SELECT
        entity_type,
        attributes,
        COUNT(*) as count
      FROM structured_data
      WHERE knowledge_source_id = $1 AND tenant_id = $2
      GROUP BY entity_type, attributes
      LIMIT 5`,
      [sourceId, req.tenant.id]
    );

    if (samples.length === 0) {
      throw new AppError(404, 'No structured data found for this source', 'NOT_FOUND');
    }

    const schemaMap = new Map<string, { type: string; examples: unknown[] }>();

    for (const sample of samples) {
      if (!sample.attributes) continue;
      for (const [key, value] of Object.entries(sample.attributes as Record<string, unknown>)) {
        if (!schemaMap.has(key)) {
          schemaMap.set(key, {
            type: Array.isArray(value) ? 'array' : typeof value,
            examples: [],
          });
        }
        const entry = schemaMap.get(key)!;
        if (entry.examples.length < 3) entry.examples.push(value);
      }
    }

    res.json({
      success: true,
      sourceId,
      entityTypes: [...new Set(samples.map((s: any) => s.entity_type))],
      detectedSchema: Object.fromEntries(schemaMap),
      totalEntities: samples.reduce((sum: number, s: any) => sum + (parseInt(s.count) || 0), 0),
    });
  } catch (err) {
    next(err);
  }
});
