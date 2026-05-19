"use strict";
// ═══════════════════════════════════════════════════════════
//  @chatbot/shared — Canonical Types
//  Used by apps/api, apps/dashboard, apps/worker
// ═══════════════════════════════════════════════════════════
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLAN_LIMITS = void 0;
// ── Plan Limits ──────────────────────────────────────────
exports.PLAN_LIMITS = {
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
//# sourceMappingURL=index.js.map