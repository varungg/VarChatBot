import { Pool, PoolClient } from 'pg';
export declare function getPool(): Pool;
export declare const db: {
    /**
     * Execute a single query on a pooled connection.
     */
    query: <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<import("pg").QueryArrayResult<T>>;
    /**
     * Acquire a client for transactions.
     * Always call client.release() in a finally block.
     */
    connect: () => Promise<PoolClient>;
    /**
     * Run a function inside a transaction — auto-commits or rolls back.
     */
    transaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>;
    /**
     * Set app.tenant_id for Row Level Security policies.
     */
    setTenantContext: (client: PoolClient, tenantId: string) => Promise<void>;
    /**
     * Graceful shutdown.
     */
    end: () => Promise<void>;
};
export type DB = typeof db;
//# sourceMappingURL=client.d.ts.map