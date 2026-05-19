export type TenantPlan = 'starter' | 'pro' | 'enterprise';
export type TenantStatus = 'active' | 'suspended' | 'churned';
export interface TenantSettings {
    tone: 'friendly' | 'professional' | 'concise';
    language: string;
    persona: string;
    primaryColor: string;
    greeting: string;
    escalationEmail?: string;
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
export interface TenantContext {
    id: string;
    shopDomain: string;
    plan: TenantPlan;
    settings: TenantSettings;
}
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
export interface DailyAnalytics {
    day: string;
    totalQueries: number;
    totalResponses: number;
    avgResponseMs: number;
    totalTokens: number;
    thumbsUp: number;
    thumbsDown: number;
    resolutionRate: number;
}
export interface AnalyticsSummary {
    period: '7d' | '30d' | '90d';
    totalQueries: number;
    resolvedByAI: number;
    avgResponseMs: number;
    escalated: number;
    daily: DailyAnalytics[];
    topQuestions: {
        question: string;
        count: number;
    }[];
}
/**
 * Extracted entity from any data source (product, article, FAQ, etc.)
 * Supports hybrid search: structured attributes + semantic full text
 */
export interface StructuredEntity {
    id: string;
    tenantId: string;
    knowledgeSourceId: string;
    entityType: string;
    entityId: string;
    attributes: Record<string, unknown>;
    fullTextContent?: string;
    embedding?: number[];
    createdAt: Date;
    updatedAt: Date;
}
/**
 * Schema definition detected/inferred from data source
 * Used by LLM to extract attributes from unstructured data
 */
export interface DetectedSchema {
    entityTypes: string[];
    schemaTemplate: Record<string, {
        type: string;
        description: string;
        examples?: string[];
    }>;
    attributeFields: string[];
    extractionInstructions: string;
}
/**
 * Result of schema detection from website samples
 */
export interface WebsiteAnalysis {
    url: string;
    detectedSchema: DetectedSchema;
    confidence: number;
    sampleEntities: Array<{
        type: string;
        attributes: Record<string, unknown>;
    }>;
}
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
export declare const PLAN_LIMITS: Record<TenantPlan, {
    monthlyQueries: number;
    maxSources: number;
    maxChunks: number;
}>;
//# sourceMappingURL=index.d.ts.map