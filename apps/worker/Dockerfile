# ─────────────────────────────────────────────────────────
#  VarChatBot Worker — Production Dockerfile
#  Runs BullMQ ingestion jobs (PDF, Excel, Shopify API, URL scraping).
#  Build context must be the monorepo root.
# ─────────────────────────────────────────────────────────

FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY apps/api/package.json             ./apps/api/
COPY apps/worker/package.json          ./apps/worker/
COPY packages/db/package.json          ./packages/db/
COPY packages/shared/package.json      ./packages/shared/

RUN npm install -g pnpm && pnpm install --frozen-lockfile

COPY packages/   ./packages/
COPY apps/worker/ ./apps/worker/

RUN pnpm --filter @chatbot/shared build && \
    pnpm --filter @chatbot/db build && \
    pnpm --filter @chatbot/worker build

# ── Runtime ───────────────────────────────────────────────
FROM node:20-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -g 1001 -S nodejs && adduser -S varchatbot -u 1001

COPY --from=builder --chown=varchatbot:nodejs /app/node_modules        ./node_modules
COPY --from=builder --chown=varchatbot:nodejs /app/packages            ./packages
COPY --from=builder --chown=varchatbot:nodejs /app/apps/worker/dist    ./apps/worker/dist
COPY --from=builder --chown=varchatbot:nodejs /app/apps/worker/package.json ./apps/worker/package.json

USER varchatbot
WORKDIR /app/apps/worker

CMD ["node", "dist/index.js"]
