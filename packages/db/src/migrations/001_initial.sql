-- ════════════════════════════════════════════════════════════════════
--  Migration 001: Initial Schema
--  PostgreSQL 16 + pgvector
--  Run order: this file is auto-executed by Docker on first init
-- ════════════════════════════════════════════════════════════════════

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- For BM25 keyword search

-- ─────────────────────────────────────────────────────────
--  TENANTS
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tenants (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain     TEXT        NOT NULL UNIQUE,   -- 'acme.myshopify.com'
  widget_origin   TEXT,                          -- custom storefront domain
  access_token    TEXT        NOT NULL,          -- AES-256 encrypted Shopify token
  webhook_secret  TEXT        NOT NULL,          -- HMAC widget validation secret
  plan            TEXT        NOT NULL DEFAULT 'starter'
                              CHECK (plan IN ('starter', 'pro', 'enterprise')),
  status          TEXT        NOT NULL DEFAULT 'active'
                              CHECK (status IN ('active', 'suspended', 'churned')),
  settings        JSONB       NOT NULL DEFAULT '{}',
                              -- { tone, language, persona, primaryColor, greeting }
  monthly_query_count INT     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenants_shop_domain ON tenants(shop_domain);
CREATE INDEX IF NOT EXISTS idx_tenants_status      ON tenants(status) WHERE status = 'active';

-- ─────────────────────────────────────────────────────────
--  KNOWLEDGE SOURCES
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS knowledge_sources (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            TEXT        NOT NULL,
  source_type     TEXT        NOT NULL
                              CHECK (source_type IN ('pdf', 'excel', 'shopify_api', 'database', 'url')),
  file_path       TEXT,                          -- S3 key for uploaded files
  file_size_bytes BIGINT,
  config          JSONB,                         -- encrypted conn strings / API config
  status          TEXT        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'processing', 'active', 'failed')),
  chunk_count     INT         NOT NULL DEFAULT 0,
  error_message   TEXT,
  last_synced_at  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uk_knowledge_source_tenant UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_ks_tenant        ON knowledge_sources(tenant_id);
CREATE INDEX IF NOT EXISTS idx_ks_tenant_status ON knowledge_sources(tenant_id, status);

-- ─────────────────────────────────────────────────────────
--  EMBEDDINGS  (pgvector core table)
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS embeddings (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  knowledge_source_id UUID        NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  chunk_text          TEXT        NOT NULL,
  embedding           vector(768) NOT NULL,      -- text-embedding-004 (Gemini) dimensions
  chunk_metadata      JSONB       NOT NULL DEFAULT '{}',
                                  -- { page, row, product_id, url, sheet_name, ... }
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- IVFFlat index — 100 lists handles up to ~1M vectors efficiently
-- Run ANALYZE on the table after loading > 10k rows for best performance
CREATE INDEX IF NOT EXISTS idx_embeddings_vector
  ON embeddings USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

CREATE INDEX IF NOT EXISTS idx_embeddings_tenant         ON embeddings(tenant_id);
CREATE INDEX IF NOT EXISTS idx_embeddings_source         ON embeddings(knowledge_source_id);

-- Full-text search index for BM25 hybrid search
CREATE INDEX IF NOT EXISTS idx_embeddings_fts
  ON embeddings USING gin(to_tsvector('english', chunk_text));

-- Row Level Security — defense in depth (enforced at DB level)
ALTER TABLE embeddings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_embeddings') THEN
    CREATE POLICY tenant_isolation_embeddings ON embeddings
      USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────
--  STRUCTURED DATA  (hybrid: raw attributes + unstructured text)
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS structured_data (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  knowledge_source_id UUID        NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,

  -- Entity classification: 'product', 'article', 'faq', 'collection', 'page', etc.
  entity_type         TEXT        NOT NULL,

  -- Unique identifier for this entity within the source (product_id, sku, url_slug, etc.)
  -- Allows deduplication and updates
  entity_id           VARCHAR(255) NOT NULL,

  -- Flexible schema: adapts to any website type via JSONB
  -- Examples:
  -- { "name": "Blue Shirt", "color": "blue", "size": ["S","M","L"], "price": 29.99, "sku": "TSH-BLU-001" }
  -- { "title": "How to Install", "category": "FAQ", "steps": [...] }
  -- { "name": "Electronics", "product_count": 150, "description": "..." }
  attributes          JSONB       NOT NULL DEFAULT '{}',

  -- Full unstructured text for semantic search / fallback
  full_text_content   TEXT,

  -- Vector embedding for semantic search (reuses Gemini dimensions)
  embedding           vector(1536),

  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_structured_tenant_type
  ON structured_data(tenant_id, entity_type);

CREATE INDEX IF NOT EXISTS idx_structured_entity_id
  ON structured_data(tenant_id, knowledge_source_id, entity_id);

-- JSONB index for attribute queries: "WHERE attributes->>'color' = 'yellow'"
CREATE INDEX IF NOT EXISTS idx_structured_attributes_gin
  ON structured_data USING GIN (attributes);

-- Vector search index (cosine similarity)
CREATE INDEX IF NOT EXISTS idx_structured_embedding
  ON structured_data USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

-- FTS for keyword fallback
CREATE INDEX IF NOT EXISTS idx_structured_text_fts
  ON structured_data USING GIN(to_tsvector('english', full_text_content));

-- Row Level Security
ALTER TABLE structured_data ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_structured_data') THEN
    CREATE POLICY tenant_isolation_structured_data ON structured_data
      USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
  END IF;
END $$;

-- Trigger for updated_at
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_structured_data_updated_at') THEN
    CREATE TRIGGER update_structured_data_updated_at
      BEFORE UPDATE ON structured_data
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────
--  CHAT HISTORY
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chat_history (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id       UUID        NOT NULL,
  role             TEXT        NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content          TEXT        NOT NULL,
  source_chunk_ids UUID[]      DEFAULT '{}',    -- embeddings used for grounding
  tokens_used      INT         NOT NULL DEFAULT 0,
  model_used       TEXT,                        -- 'claude-sonnet-4-20250514'
  feedback         SMALLINT    CHECK (feedback IN (-1, 1)),
                               -- -1 = thumbs down, 1 = thumbs up, NULL = unrated
  response_time_ms INT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_tenant       ON chat_history(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_session      ON chat_history(session_id);
CREATE INDEX IF NOT EXISTS idx_chat_feedback     ON chat_history(tenant_id, feedback)
  WHERE feedback IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_chat_date_bucket  ON chat_history(tenant_id, created_at);

-- ─────────────────────────────────────────────────────────
--  INGESTION JOBS  (track background worker jobs)
-- ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  knowledge_source_id UUID        NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  bullmq_job_id       TEXT,
  status              TEXT        NOT NULL DEFAULT 'queued'
                                  CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  progress            INT         NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  chunks_processed    INT         NOT NULL DEFAULT 0,
  error_message       TEXT,
  started_at          TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_tenant ON ingestion_jobs(tenant_id, created_at DESC);

-- ─────────────────────────────────────────────────────────
--  UPDATED_AT trigger helper
-- ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_tenants_updated_at') THEN
    CREATE TRIGGER update_tenants_updated_at
      BEFORE UPDATE ON tenants
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_knowledge_sources_updated_at') THEN
    CREATE TRIGGER update_knowledge_sources_updated_at
      BEFORE UPDATE ON knowledge_sources
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────
--  Analytics helper view
-- ─────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW v_daily_analytics AS
SELECT
  tenant_id,
  date_trunc('day', created_at)::DATE AS day,
  COUNT(*) FILTER (WHERE role = 'user')                AS total_queries,
  COUNT(*) FILTER (WHERE role = 'assistant')           AS total_responses,
  AVG(response_time_ms) FILTER (WHERE role = 'assistant') AS avg_response_ms,
  SUM(tokens_used)                                     AS total_tokens,
  COUNT(*) FILTER (WHERE feedback = 1)                 AS thumbs_up,
  COUNT(*) FILTER (WHERE feedback = -1)                AS thumbs_down
FROM chat_history
GROUP BY tenant_id, date_trunc('day', created_at);
