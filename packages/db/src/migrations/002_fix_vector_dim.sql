-- ════════════════════════════════════════════════════════════════════
--  Migration 002: Fix structured_data embedding dimension
--  The initial schema declared vector(1536) but all embedding providers
--  (Gemini text-embedding-004 and Ollama nomic-embed-text) produce 768-dim
--  vectors. Mismatched dimensions cause INSERT failures.
-- ════════════════════════════════════════════════════════════════════

-- Drop the old ivfflat index first — ALTER COLUMN requires no dependents
DROP INDEX IF EXISTS idx_structured_embedding;

-- Change the column type from vector(1536) to vector(768)
-- USING cast is safe; existing NULL/empty rows stay NULL
ALTER TABLE structured_data
  ALTER COLUMN embedding TYPE vector(768)
  USING embedding::text::vector(768);

-- Recreate the ivfflat index with correct dimension
CREATE INDEX IF NOT EXISTS idx_structured_embedding
  ON structured_data USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);
