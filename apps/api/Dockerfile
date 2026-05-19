# ─────────────────────────────────────────────────────────
#  VarChatBot API — Production Dockerfile
#  Multi-stage build: build in full Node image, run in slim image.
#  Build context must be the monorepo root (docker build -f apps/api/Dockerfile .)
# ─────────────────────────────────────────────────────────

# ── Stage 1: Build ────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY apps/api/package.json             ./apps/api/
COPY apps/worker/package.json          ./apps/worker/
COPY packages/db/package.json          ./packages/db/
COPY packages/shared/package.json      ./packages/shared/

# Install pnpm and all dependencies
RUN npm install -g pnpm && pnpm install --frozen-lockfile

# Copy source
COPY packages/  ./packages/
COPY apps/api/  ./apps/api/

# Build shared packages first, then the API
RUN pnpm --filter @chatbot/shared build && \
    pnpm --filter @chatbot/db build && \
    pnpm --filter @chatbot/api build

# ── Stage 2: Runtime ──────────────────────────────────────
FROM node:20-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && adduser -S varchatbot -u 1001

# Copy only what's needed to run
COPY --from=builder --chown=varchatbot:nodejs /app/node_modules      ./node_modules
COPY --from=builder --chown=varchatbot:nodejs /app/packages          ./packages
COPY --from=builder --chown=varchatbot:nodejs /app/apps/api/dist     ./apps/api/dist
COPY --from=builder --chown=varchatbot:nodejs /app/apps/api/package.json ./apps/api/package.json

# Local uploads directory (used if STORAGE_BACKEND=local)
RUN mkdir -p /app/uploads && chown -R varchatbot:nodejs /app/uploads

USER varchatbot

WORKDIR /app/apps/api

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:4000/api/health || exit 1

CMD ["node", "dist/index.js"]
