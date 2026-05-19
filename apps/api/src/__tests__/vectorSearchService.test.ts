import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { VectorSearchService } from '../services/vectorSearchService';
import { db } from '@chatbot/db';

jest.mock('@chatbot/db');

// Gemini mock — constructor must not throw; embedContent returns a mock vector.
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: jest.fn().mockReturnValue({
      embedContent: jest.fn().mockResolvedValue({
        embedding: { values: new Array(768).fill(0.1) },
      } as any),
    }),
  })),
}));

jest.mock('ollama', () => {
  const MOCK_EMBEDDING = new Array(768).fill(0.1);
  return {
    Ollama: jest.fn().mockImplementation(() => ({
      embed: jest.fn().mockResolvedValue({
        embeddings: [MOCK_EMBEDDING],
      } as any),
    })),
  };
});

const mockDb = db as jest.Mocked<typeof db>;
const TENANT_ID = 'tenant-uuid-abc123';

describe('VectorSearchService', () => {
  let service: VectorSearchService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new VectorSearchService(TENANT_ID);
  });

  // ── keywordSearch() ────────────────────────────────────
  // (replaces the former single-layer `search()` method)

  describe('keywordSearch()', () => {
    it('always includes tenant_id = $1 in SQL query', async () => {
      mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

      await service.keywordSearch('blue hoodie in stock?');

      expect(mockDb.query).toHaveBeenCalledTimes(1);
      const [sql, params] = (mockDb.query as jest.Mock).mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('e.tenant_id = $1');
      expect(params[0]).toBe(TENANT_ID);
    });

    it('returns empty array when no matches found', async () => {
      mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

      const results = await service.keywordSearch('gibberish xyz 123');
      expect(results).toEqual([]);
    });

    it('filters by sourceType when provided', async () => {
      mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

      await service.keywordSearch('products', { sourceType: 'shopify_api' });

      const [sql] = (mockDb.query as jest.Mock).mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('ks.source_type = $');
    });

    it('filters by sourceIds when provided', async () => {
      mockDb.query.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

      await service.keywordSearch('test', { sourceIds: ['uuid-1', 'uuid-2'] });

      const [sql, params] = (mockDb.query as jest.Mock).mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('knowledge_source_id = ANY');
      expect(params).toContainEqual(['uuid-1', 'uuid-2']);
    });
  });

  // ── hybridSearch() ─────────────────────────────────────

  describe('hybridSearch()', () => {
    it('calls search layers and returns merged results', async () => {
      // structured vector search, vector search, keyword search
      mockDb.query
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any) // structured vector
        .mockResolvedValueOnce({ rows: [{ id: 'chunk-1', chunkText: 'product info', similarityScore: 0.9 }], rowCount: 1 } as any) // vector
        .mockResolvedValueOnce({ rows: [{ id: 'chunk-2', chunkText: 'return policy', similarityScore: 0.6 }], rowCount: 1 } as any); // keyword

      const results = await service.hybridSearch('product return');
      expect(results.length).toBeGreaterThan(0);
    });

    it('deduplicates overlapping results by id', async () => {
      const sharedChunk = { id: 'shared-chunk', chunkText: 'shared', similarityScore: 0.85 };
      mockDb.query
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
        .mockResolvedValueOnce({ rows: [sharedChunk], rowCount: 1 } as any)
        .mockResolvedValueOnce({ rows: [sharedChunk], rowCount: 1 } as any);

      const results = await service.hybridSearch('test');
      const ids = results.map(r => r.id);
      expect(ids.filter(id => id === 'shared-chunk').length).toBe(1);
    });
  });
});
