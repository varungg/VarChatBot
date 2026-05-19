# Shopify AI Chatbot SaaS

A production-ready, multi-tenant AI chatbot platform for Shopify stores. Merchants install the app, configure their knowledge base, and get an AI-powered chat widget that answers customer questions using their actual store data.

---

## ✨ Features

| Feature | Details |
|---|---|
| **Multi-tenancy** | Row-level `tenant_id` isolation + PostgreSQL RLS |
| **RAG Pipeline** | Hybrid vector (pgvector) + keyword (BM25) search with RRF fusion |
| **AI Model** | Claude Sonnet via Anthropic API (streaming SSE) |
| **Embeddings** | OpenAI `text-embedding-3-small` (1536 dims) |
| **Knowledge Sources** | PDF, Excel, Shopify API, External DB |
| **Real-time Widget** | SSE streaming, feedback (👍/👎), source citations |
| **Dashboard** | Next.js 14, Recharts analytics, knowledge source management |
| **Background Jobs** | BullMQ + Redis for async ingestion with retry |
| **Security** | HMAC webhook verification, AES-256 token encryption, rate limiting |

---

## 🏗️ Architecture

```
apps/
├── dashboard/    # Next.js 14 App Router — merchant analytics dashboard
├── api/          # Express API Gateway — chat, auth, sources, webhooks
└── worker/       # BullMQ worker — background embedding ingestion

packages/
├── db/           # PostgreSQL client + migrations (pgvector)
└── shared/       # TypeScript types, crypto utils (used by all apps)

extensions/
└── chat-widget/  # Shopify Theme App Extension + storefront widget.js
```

---

## 🚀 Quick Start

### Prerequisites
- Node.js >= 20
- Docker & Docker Compose
- Shopify Partner account + app

### 1. Install dependencies
```bash
npm install
```

### 2. Start infrastructure
```bash
docker-compose up -d
# Starts: PostgreSQL 16 (pgvector), Redis 7, Redis Commander UI
```

### 3. Configure environment
```bash
cp .env.example .env
# Fill in: OPENAI_API_KEY, ANTHROPIC_API_KEY, SHOPIFY_APP_KEY, SHOPIFY_APP_SECRET
# Set ENCRYPTION_KEY to any 32+ character string
```

### 4. Run database migrations
```bash
npm run db:migrate
```

### 5. Start all services
```bash
npm run dev
# Starts: dashboard (3000), api (4000), worker (background)
```

### 6. Local Shopify development (ngrok)
```bash
ngrok http 4000
# Update SHOPIFY_APP_URL in .env with your ngrok URL
# Configure in Shopify Partners dashboard
```

---

## 📂 Key Files

| File | Purpose |
|---|---|
| `apps/api/src/middleware/tenantMiddleware.ts` | Resolves tenant from every request |
| `apps/api/src/services/vectorSearchService.ts` | Hybrid vector + keyword search |
| `apps/api/src/services/ragOrchestrator.ts` | Full RAG pipeline + streaming |
| `apps/worker/src/processors/embeddingProcessor.ts` | Ingestion pipeline |
| `apps/worker/src/parsers/` | PDF, Excel, Shopify API parsers |
| `packages/db/src/migrations/001_initial.sql` | Full database schema |
| `extensions/chat-widget/assets/widget.js` | Storefront chat widget |

---

## 🗄️ Database Schema

```
tenants              — one row per Shopify store
knowledge_sources    — uploaded files / connected data sources
embeddings           — pgvector chunks (IVFFlat indexed)
chat_history         — all conversations with feedback
ingestion_jobs       — background worker job tracking
```

---

## 🔒 Security

- **Shopify HMAC** verification on all OAuth callbacks and webhooks
- **AES-256-GCM** encryption for access tokens stored in DB
- **HMAC signature** validation for widget requests
- **PostgreSQL RLS** policy as defense-in-depth for tenant isolation
- **Rate limiting** per tenant on chat endpoint (Redis-backed)
- **No PII** stored in vector chunk text by default

---

## 🧪 Testing

```bash
# Run all tests
npm run test

# Run specific app tests
cd apps/api && npm test
cd apps/worker && npm test
```

Test coverage includes:
- Tenant middleware: isolation, auth flows, HMAC validation
- VectorSearchService: tenant scoping, hybrid search, deduplication
- Chunker: boundary handling, overlap, metadata

---

## 🔧 Configuration

### Plan Limits (in `packages/shared/src/types/index.ts`)
```typescript
starter:    1,000 queries/mo,  3 sources,  10k chunks
pro:       20,000 queries/mo, 20 sources, 200k chunks
enterprise:    unlimited
```

### Embedding Model
Change `EMBEDDING_MODEL` in `vectorSearchService.ts`. If switching from `text-embedding-3-small` (1536 dims) to a different model, update the `vector(1536)` column type in the migration.

### LLM Provider
`RagOrchestrator` uses Anthropic Claude by default. The constructor accepts an injectable client — swap to OpenAI by passing an adapter that implements the same streaming interface.

---

## 📦 Deployment

### API + Worker
```bash
npm run build
# Deploy apps/api/dist/ and apps/worker/dist/ to your Node.js host
# Recommended: Railway, Render, or EC2 with PM2
```

### Dashboard
```bash
cd apps/dashboard && npm run build
# Deploy .next/ to Vercel, Cloudflare Pages, or any Next.js host
```

### Widget CDN
```bash
# Upload extensions/chat-widget/assets/widget.js to S3 + CloudFront
# Set WIDGET_CDN_URL in .env
```

### Database
- Use managed PostgreSQL with pgvector (Neon, Supabase, AWS RDS, Tembo)
- Run `npm run db:migrate` after deploy

---

## 📈 Scaling Notes

- **API**: Stateless Express — horizontal scaling with load balancer. No sticky sessions required.
- **Worker**: Scale concurrency via `BULLMQ_CONCURRENCY` env. Multiple worker pods safe (BullMQ handles distribution).
- **pgvector**: IVFFlat with `lists=100` handles ~1M vectors. For >10M vectors, consider HNSW index.
- **Redis**: Single instance fine for development. Use Redis Cluster or Upstash in production.

---

## 📄 License

MIT
