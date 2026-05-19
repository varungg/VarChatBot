// ═══════════════════════════════════════════════════════════
//  @chatbot/shared — Canonical Types
//  Used by apps/api, apps/dashboard, apps/worker
// ═══════════════════════════════════════════════════════════

// ── Tenant ───────────────────────────────────────────────

export type TenantPlan = 'starter' | 'pro' | 'enterprise';
export type TenantStatus = 'active' | 'suspended' | 'churned';

export interface TenantSettings {
  tone: 'friendly' | 'professional' | 'concise';
  language: string;           // BCP-47: 'en', 'es', 'fr', etc.
  persona: string;            // Bot name shown in widget header
  primaryColor: string;       // Hex color for widget UI
  greeting: string;           // Initial bot message
  escalationEmail?: string;   // Forward unresolved chats here

  // ── Agent Training Fields ──────────────────────────────
  businessDescription?: string;    // What the store sells, business type
  productCategories?: string[];    // e.g. ['Skateboards', 'Helmets', 'Wheels']
  customInstructions?: string;     // Free-form instructions for the AI
  restrictedTopics?: string[];     // Topics the bot should NOT discuss
  fallbackResponse?: string;       // What to say when no relevant answer
  offerAlternatives?: boolean;     // Suggest related items when exact match not found
  behaviorRules?: BehaviorRule[];  // Structured rules for bot behavior
  faqs?: FaqEntry[];               // Custom Q&A pairs the bot should know
}

export interface BehaviorRule {
  trigger: string;     // When this situation occurs
  action: string;      // Do this
}

export interface FaqEntry {
  question: string;
  answer: string;
}

export interface Tenant {
  id: string;
  shopDomain: string;
  widgetOrigin?: string;
  plan: TenantPlan;
  status: TenantStatus;
  settings: TenantSettings;
  monthlyQueryCount: number;
  createdAt: Date;
  updatedAt: Date;
}

// Lean version attached to req.tenant (never expose access_token)
export interface TenantContext {
  id: string;
  shopDomain: string;
  plan: TenantPlan;
  settings: TenantSettings;
}

// ── Knowledge Sources ────────────────────────────────────

export type SourceType = 'pdf' | 'excel' | 'shopify_api' | 'database' | 'url';
export type SourceStatus = 'pending' | 'processing' | 'active' | 'failed';

export interface KnowledgeSource {
  id: string;
  tenantId: string;
  name: string;
  sourceType: SourceType;
  filePath?: string;
  fileSizeBytes?: number;
  config?: Record<string, unknown>;
  status: SourceStatus;
  chunkCount: number;
  errorMessage?: string;
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSourceDto {
  name: string;
  sourceType: SourceType;
  filePath?: string;
  fileSizeBytes?: number;
  config?: Record<string, unknown>;
}

// ── Embeddings ───────────────────────────────────────────

export interface EmbeddingChunk {
  id: string;
  tenantId: string;
  knowledgeSourceId: string;
  chunkText: string;
  embedding: number[];
  chunkMetadata: Record<string, unknown>;
  createdAt: Date;
}

export interface SearchResult extends Omit<EmbeddingChunk, 'embedding'> {
  sourceName: string;
  sourceType: SourceType;
  similarityScore?: number;
  fusionScore?: number;
}

// ── Chat ─────────────────────────────────────────────────

export type MessageRole = 'user' | 'assistant' | 'system';

export interface ChatMessage {
  role: MessageRole;
  content: string;
}

export interface ChatHistory {
  id: string;
  tenantId: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  sourceChunkIds: string[];
  tokensUsed: number;
  modelUsed?: string;
  feedback?: -1 | 1;
  responseTimeMs?: number;
  createdAt: Date;
}

export interface ChatRequest {
  sessionId: string;
  message: string;
  history?: ChatMessage[];
}

export interface ChatResponse {
  response: string;
  sources: SourceCitation[];
  grounded: boolean;
  tokensUsed: number;
  responseTimeMs: number;
}

export interface SourceCitation {
  name: string;
  type: SourceType;
  score: number;
}

// ── Analytics ────────────────────────────────────────────

export interface DailyAnalytics {
  day: string;              // ISO date string
  totalQueries: number;
  totalResponses: number;
  avgResponseMs: number;
  totalTokens: number;
  thumbsUp: number;
  thumbsDown: number;
  resolutionRate: number;   // computed: 1 - (escalated / total)
}

export interface AnalyticsSummary {
  period: '7d' | '30d' | '90d';
  totalQueries: number;
  resolvedByAI: number;
  avgResponseMs: number;
  escalated: number;
  daily: DailyAnalytics[];
  topQuestions: { question: string; count: number }[];
}

// ── Structured Data ──────────────────────────────────────

/**
 * Extracted entity from any data source (product, article, FAQ, etc.)
 * Supports hybrid search: structured attributes + semantic full text
 */
export interface StructuredEntity {
  id: string;
  tenantId: string;
  knowledgeSourceId: string;
  entityType: string;        // 'product', 'article', 'faq', 'collection', etc.
  entityId: string;          // Unique within source (sku, url_slug, id, etc.)
  attributes: Record<string, unknown>; // Flexible JSONB: { color, size, price, etc. }
  fullTextContent?: string;  // For semantic search fallback
  embedding?: number[];      // Vector embedding (optional, computed separately)
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Schema definition detected/inferred from data source
 * Used by LLM to extract attributes from unstructured data
 */
export interface DetectedSchema {
  entityTypes: string[];                    // ['product', 'collection']
  schemaTemplate: Record<string, {
    type: string;                            // 'string', 'number', 'array', 'boolean'
    description: string;
    examples?: string[];
  }>;
  attributeFields: string[];                // ['name', 'color', 'price', 'size']
  extractionInstructions: string;           // LLM prompt guidance
}

/**
 * Result of schema detection from website samples
 */
export interface WebsiteAnalysis {
  url: string;
  detectedSchema: DetectedSchema;
  confidence: number;                       // 0-1, how confident in auto-detection
  sampleEntities: Array<{ type: string; attributes: Record<string, unknown> }>;
}

// ── Ingestion ────────────────────────────────────────────

export interface RawChunk {
  text: string;
  metadata: {
    page?: number;
    row?: number;
    productId?: string;
    url?: string;
    sheetName?: string;
    [key: string]: unknown;
  };
}

/**
 * Enhanced raw chunk with structured data extraction hint
 * Parser returns both unstructured text + pre-extracted attributes
 */
export interface EnrichedChunk extends RawChunk {
  structuredData?: {
    entityType: string;
    entityId: string;
    attributes: Record<string, unknown>;
  };
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface IngestionJob {
  id: string;
  tenantId: string;
  knowledgeSourceId: string;
  bullmqJobId?: string;
  status: JobStatus;
  progress: number;
  chunksProcessed: number;
  errorMessage?: string;
  startedAt?: Date;
  completedAt?: Date;
  createdAt: Date;
}

// ── API Responses ────────────────────────────────────────

export interface ApiSuccess<T = unknown> {
  success: true;
  data: T;
}

export interface ApiError {
  success: false;
  error: string;
  code?: string;
}

export type ApiResponse<T = unknown> = ApiSuccess<T> | ApiError;

// ── Plan Limits ──────────────────────────────────────────

export const PLAN_LIMITS: Record<TenantPlan, {
  monthlyQueries: number;
  maxSources: number;
  maxChunks: number;
}> = {
  starter: {
    monthlyQueries: 1_000,
    maxSources: 3,
    maxChunks: 10_000,
  },
  pro: {
    monthlyQueries: 20_000,
    maxSources: 20,
    maxChunks: 200_000,
  },
  enterprise: {
    monthlyQueries: Infinity,
    maxSources: Infinity,
    maxChunks: Infinity,
  },
};
