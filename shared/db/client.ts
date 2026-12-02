import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

let pool: Pool | null = null;

/**
 * On Cloudflare Workers a connection can't be shared between requests, so worker.ts runs each
 * request inside `globalThis.__dbScope` (an AsyncLocalStorage) and every request gets its own small
 * pool. Hyperdrive does the real pooling in front of Postgres. On Node there is one pool per process.
 */
type Scope = { getStore(): { pool?: Pool } | undefined };
declare global {
  var __dbScope: Scope | undefined;
}

function newPool(max: number): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return new Pool({ connectionString: url, max });
}

/** The app's pool. It connects as proveandlaunch_app, so RLS applies to every query. */
export function getPool(): Pool {
  const store = globalThis.__dbScope?.getStore();
  if (store) return (store.pool ??= newPool(Number(process.env.DB_POOL_MAX_PER_REQUEST ?? 3)));
  return (pool ??= newPool(Number(process.env.DB_POOL_MAX ?? 10)));
}

export type Queryable = {
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
};

export type { PoolClient };
