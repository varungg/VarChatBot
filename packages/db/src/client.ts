import { Pool, PoolClient } from 'pg';

// Singleton connection pool — shared across the process
let pool: Pool | null = null;

export function getPool(): Pool {
  if (pool) return pool;

  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    min: parseInt(process.env.DATABASE_POOL_MIN ?? '2'),
    max: parseInt(process.env.DATABASE_POOL_MAX ?? '10'),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl:
      process.env.NODE_ENV === 'production'
        ? { rejectUnauthorized: true }
        : false,
  });

  pool.on('error', (err) => {
    console.error('[DB Pool] Unexpected error on idle client', err);
  });

  return pool;
}

export const db = {
  /**
   * Execute a single query on a pooled connection.
   */
  query: async <T = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ) => {
    const p = getPool();
    const start = Date.now();
    const result = await p.query<T>(text, params);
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
  connect: (): Promise<PoolClient> => getPool().connect(),

  /**
   * Run a function inside a transaction — auto-commits or rolls back.
   */
  transaction: async <T>(fn: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  /**
   * Set app.tenant_id for Row Level Security policies.
   */
  setTenantContext: async (client: PoolClient, tenantId: string) => {
    // Use set_config with parameterized query to prevent SQL injection.
    // Third arg = true means LOCAL (transaction-scoped), same as SET LOCAL.
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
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

export type DB = typeof db;
