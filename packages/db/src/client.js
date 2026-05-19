"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.db = void 0;
exports.getPool = getPool;
const pg_1 = require("pg");
// Singleton connection pool — shared across the process
let pool = null;
function getPool() {
    if (pool)
        return pool;
    pool = new pg_1.Pool({
        connectionString: process.env.DATABASE_URL,
        min: parseInt(process.env.DATABASE_POOL_MIN ?? '2'),
        max: parseInt(process.env.DATABASE_POOL_MAX ?? '10'),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        ssl: process.env.NODE_ENV === 'production'
            ? { rejectUnauthorized: true }
            : false,
    });
    pool.on('error', (err) => {
        console.error('[DB Pool] Unexpected error on idle client', err);
    });
    return pool;
}
exports.db = {
    /**
     * Execute a single query on a pooled connection.
     */
    query: async (text, params) => {
        const p = getPool();
        const start = Date.now();
        const result = await p.query(text, params);
        const duration = Date.now() - start;
        if (process.env.NODE_ENV === 'development' && duration > 200) {
            console.warn(`[DB] Slow query (${duration}ms):`, text.slice(0, 120));
        }
        return result;
    },
    /**
     * Acquire a client for transactions.
     * Always call client.release() in a finally block.
     */
    connect: () => getPool().connect(),
    /**
     * Run a function inside a transaction — auto-commits or rolls back.
     */
    transaction: async (fn) => {
        const client = await getPool().connect();
        try {
            await client.query('BEGIN');
            const result = await fn(client);
            await client.query('COMMIT');
            return result;
        }
        catch (err) {
            await client.query('ROLLBACK');
            throw err;
        }
        finally {
            client.release();
        }
    },
    /**
     * Set app.tenant_id for Row Level Security policies.
     */
    setTenantContext: async (client, tenantId) => {
        await client.query(`SET LOCAL app.tenant_id = '${tenantId}'`);
    },
    /**
     * Graceful shutdown.
     */
    end: async () => {
        if (pool) {
            await pool.end();
            pool = null;
        }
    },
};
//# sourceMappingURL=client.js.map