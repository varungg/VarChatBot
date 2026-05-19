import { GoogleGenerativeAI } from '@google/generative-ai';
import { Ollama } from 'ollama';
import { db } from '@chatbot/db';
import type { SearchResult, SourceType } from '@chatbot/shared';

// ── Embedding providers ───────────────────────────────────
const GOOGLE_AI_KEY = process.env.GOOGLE_AI_API_KEY ?? '';
const genAI = GOOGLE_AI_KEY ? new GoogleGenerativeAI(GOOGLE_AI_KEY) : null;
const GEMINI_EMBED_MODEL = process.env.GEMINI_EMBED_MODEL ?? 'text-embedding-004';

const ollama = new Ollama({ host: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' });
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text';

const DEFAULT_THRESHOLD = parseFloat(process.env.SIMILARITY_THRESHOLD ?? '0.3');
const DEFAULT_LIMIT = parseInt(process.env.MAX_CONTEXT_CHUNKS ?? '6');

interface SearchOptions {
  threshold?: number;
  limit?: number;
  sourceIds?: string[];
  sourceType?: SourceType;
}

export interface StructuredSearchResult {
  id: string;
  tenantId: string;
  knowledgeSourceId: string;
  entityType: string;
  entityId: string;
  attributes: Record<string, unknown>;
  text: string;
  sourceName: string;
  sourceType: SourceType;
  score: number;
}

/**
 * VectorSearchService
 *
 * Multi-layer search: structured_data + embeddings (vector + keyword).
 * All queries are scoped to tenantId.
 * Embeds query ONCE and reuses the vector across all vector searches.
 */
export class VectorSearchService {
  constructor(private readonly tenantId: string) {}

  /**
   * Embed a user query — Gemini text-embedding-004 primary, Ollama fallback.
   */
  async embedQuery(query: string): Promise<number[]> {
    const text = query.trim().slice(0, 8192);

    if (genAI) {
      try {
        const model = genAI.getGenerativeModel({ model: GEMINI_EMBED_MODEL });
        const result = await model.embedContent(text);
        return result.embedding.values;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        console.warn('[VectorSearch] Gemini embed failed, falling back to Ollama:', msg.slice(0, 120));
      }
    }

    // Ollama fallback
    const result = await ollama.embed({ model: OLLAMA_EMBED_MODEL, input: text });
    return result.embeddings[0];
  }

  /**
   * Keyword search on structured_data (no embedding needed).
   */
  async structuredSearch(query: string, options: SearchOptions = {}): Promise<StructuredSearchResult[]> {
    const { limit = DEFAULT_LIMIT } = options;

    const { rows } = await db.query<StructuredSearchResult>(
      `SELECT
        sd.id,
        sd.tenant_id       AS "tenantId",
        sd.knowledge_source_id AS "knowledgeSourceId",
        sd.entity_type      AS "entityType",
        sd.entity_id        AS "entityId",
        sd.attributes,
        sd.full_text_content AS text,
        ks.name             AS "sourceName",
        ks.source_type      AS "sourceType",
        ts_rank(to_tsvector('english', sd.full_text_content),
                plainto_tsquery('english', $2)) AS score
      FROM structured_data sd
      JOIN knowledge_sources ks
        ON ks.id = sd.knowledge_source_id
        AND ks.tenant_id = sd.tenant_id
        AND ks.status = 'active'
      WHERE sd.tenant_id = $1
        AND (
          to_tsvector('english', sd.full_text_content) @@ plainto_tsquery('english', $2)
          OR sd.full_text_content ILIKE '%' || $2 || '%'
        )
      ORDER BY score DESC
      LIMIT $3`,
      [this.tenantId, query, limit]
    );

    return rows;
  }

  /**
   * Vector search on structured_data (uses pre-computed embedding).
   */
  private async structuredVectorSearchWithEmbedding(
    embeddingJson: string,
    options: SearchOptions = {}
  ): Promise<StructuredSearchResult[]> {
    const { threshold = DEFAULT_THRESHOLD, limit = DEFAULT_LIMIT } = options;

    const { rows } = await db.query<StructuredSearchResult>(
      `SELECT
        sd.id,
        sd.tenant_id       AS "tenantId",
        sd.knowledge_source_id AS "knowledgeSourceId",
        sd.entity_type      AS "entityType",
        sd.entity_id        AS "entityId",
        sd.attributes,
        sd.full_text_content AS text,
        ks.name             AS "sourceName",
        ks.source_type      AS "sourceType",
        1 - (sd.embedding <=> $2::vector) AS score
      FROM structured_data sd
      JOIN knowledge_sources ks
        ON ks.id = sd.knowledge_source_id
        AND ks.tenant_id = sd.tenant_id
        AND ks.status = 'active'
      WHERE sd.tenant_id = $1
        AND sd.embedding IS NOT NULL
        AND 1 - (sd.embedding <=> $2::vector) >= $3
      ORDER BY sd.embedding <=> $2::vector
      LIMIT $4`,
      [this.tenantId, embeddingJson, threshold, limit]
    );

    return rows;
  }

  /**
   * Vector search on embeddings table (uses pre-computed embedding).
   */
  private async searchWithEmbedding(
    embeddingJson: string,
    options: SearchOptions = {}
  ): Promise<SearchResult[]> {
    const {
      threshold = DEFAULT_THRESHOLD,
      limit = DEFAULT_LIMIT,
      sourceIds,
      sourceType,
    } = options;

    const conditions: string[] = [
      'e.tenant_id = $1',
      '1 - (e.embedding <=> $2::vector) >= $3',
    ];
    const params: unknown[] = [this.tenantId, embeddingJson, threshold];

    if (sourceIds?.length) {
      params.push(sourceIds);
      conditions.push(`e.knowledge_source_id = ANY($${params.length}::uuid[])`);
    }
    if (sourceType) {
      params.push(sourceType);
      conditions.push(`ks.source_type = $${params.length}`);
    }
    params.push(limit);

    const sql = `
      SELECT
        e.id,
        e.tenant_id        AS "tenantId",
        e.knowledge_source_id AS "knowledgeSourceId",
        e.chunk_text       AS "chunkText",
        e.chunk_metadata   AS "chunkMetadata",
        e.created_at       AS "createdAt",
        ks.name            AS "sourceName",
        ks.source_type     AS "sourceType",
        1 - (e.embedding <=> $2::vector) AS "similarityScore"
      FROM embeddings e
      JOIN knowledge_sources ks
        ON ks.id = e.knowledge_source_id
           AND ks.tenant_id = e.tenant_id
           AND ks.status = 'active'
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.embedding <=> $2::vector
      LIMIT $${params.length}
    `;

    const { rows } = await db.query<SearchResult>(sql, params);
    return rows;
  }

  /**
   * Full-text BM25-style keyword search (no embedding needed).
   */
  async keywordSearch(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    const { limit = DEFAULT_LIMIT, sourceIds, sourceType } = options;

    const conditions: string[] = [
      'e.tenant_id = $1',
      `to_tsvector('english', e.chunk_text) @@ plainto_tsquery('english', $2)`,
    ];
    const params: unknown[] = [this.tenantId, query];

    if (sourceIds?.length) {
      params.push(sourceIds);
      conditions.push(`e.knowledge_source_id = ANY($${params.length}::uuid[])`);
    }
    if (sourceType) {
      params.push(sourceType);
      conditions.push(`ks.source_type = $${params.length}`);
    }
    params.push(limit);

    const { rows } = await db.query<SearchResult>(
      `SELECT
        e.id,
        e.tenant_id        AS "tenantId",
        e.knowledge_source_id AS "knowledgeSourceId",
        e.chunk_text       AS "chunkText",
        e.chunk_metadata   AS "chunkMetadata",
        e.created_at       AS "createdAt",
        ks.name            AS "sourceName",
        ks.source_type     AS "sourceType",
        ts_rank(to_tsvector('english', e.chunk_text),
                plainto_tsquery('english', $2)) AS "similarityScore"
       FROM embeddings e
       JOIN knowledge_sources ks
         ON ks.id = e.knowledge_source_id
            AND ks.tenant_id = e.tenant_id
            AND ks.status = 'active'
       WHERE ${conditions.join(' AND ')}
       ORDER BY "similarityScore" DESC
       LIMIT $${params.length}`,
      params
    );

    return rows;
  }

  /**
   * Main search entry point.
   *
   * Embeds query ONCE, then runs 3 searches in parallel:
   *   1. structured_data vector search
   *   2. embeddings vector search
   *   3. keyword search (no embedding needed)
   *
   * Falls back to keyword-only if embedding API is rate limited.
   * Uses 1 embedding API call + 1 LLM call per chat = 2 Gemini calls total.
   */
  async hybridSearch(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    const limit = options.limit ?? DEFAULT_LIMIT;

    // Step 1: Embed query ONCE (1 API call instead of 2)
    let embeddingJson: string | null = null;
    try {
      const embedding = await this.embedQuery(query);
      embeddingJson = JSON.stringify(embedding);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      console.warn('[VectorSearch] Embedding failed (rate limit?), using keyword-only:', msg.slice(0, 100));
    }

    // Step 2: Run searches in parallel
    if (embeddingJson) {
      // Full search: vector + structured + keyword
      const [structuredResults, vectorResults, keywordResults] = await Promise.all([
        this.structuredVectorSearchWithEmbedding(embeddingJson, { ...options, limit: Math.ceil(limit / 2) }).catch(() => [] as StructuredSearchResult[]),
        this.searchWithEmbedding(embeddingJson, options).catch(() => [] as SearchResult[]),
        this.keywordSearch(query, options),
      ]);

      const structuredAsSearchResults = structuredResults.map((sr) => this.toSearchResult(sr));
      return this.rrfFusion(structuredAsSearchResults, vectorResults, keywordResults, limit);
    }

    // Fallback: keyword-only (no embedding API available)
    const [structuredKeyword, keywordResults] = await Promise.all([
      this.structuredSearch(query, { ...options, limit }),
      this.keywordSearch(query, options),
    ]);

    const structuredAsSearchResults = structuredKeyword.map((sr) => this.toSearchResult(sr));
    return this.rrfFusion(structuredAsSearchResults, [], keywordResults, limit);
  }

  /**
   * Convert StructuredSearchResult to SearchResult for merging.
   */
  private toSearchResult(sr: StructuredSearchResult): SearchResult {
    return {
      id: sr.id,
      tenantId: sr.tenantId,
      knowledgeSourceId: sr.knowledgeSourceId,
      chunkText: this.formatStructuredEntity(sr),
      chunkMetadata: { entityType: sr.entityType, entityId: sr.entityId, attributes: sr.attributes },
      createdAt: new Date(),
      sourceName: sr.sourceName,
      sourceType: sr.sourceType,
      similarityScore: sr.score,
    };
  }

  /**
   * Format a structured entity into readable text for the LLM context.
   */
  private formatStructuredEntity(entity: StructuredSearchResult): string {
    const attrs = entity.attributes;
    if (!attrs || Object.keys(attrs).length === 0) return entity.text;

    const lines: string[] = [];
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== null && value !== undefined && value !== '') {
        const label = key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
        lines.push(`${label}: ${value}`);
      }
    }

    return lines.length > 0 ? lines.join('\n') : entity.text;
  }

  /**
   * 3-way Reciprocal Rank Fusion — merges structured, vector, and keyword results.
   */
  private rrfFusion(
    structuredResults: SearchResult[],
    vecResults: SearchResult[],
    kwResults: SearchResult[],
    limit: number,
    k = 60
  ): SearchResult[] {
    const scores = new Map<string, { data: SearchResult; score: number }>();

    const addScore = (results: SearchResult[], weight: number) => {
      results.forEach((r, i) => {
        const prev = scores.get(r.id) ?? { data: r, score: 0 };
        scores.set(r.id, {
          data: r,
          score: prev.score + weight / (k + i + 1),
        });
      });
    };

    addScore(structuredResults, 0.5);
    addScore(vecResults, 0.35);
    addScore(kwResults, 0.15);

    return [...scores.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((v) => ({ ...v.data, fusionScore: v.score }));
  }
}
