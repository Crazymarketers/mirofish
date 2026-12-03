import { Client, type ClientConfig } from "pg";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const DIR = path.join(__dirname, "migrations");
// Any fixed number works; every migration run takes this lock, so overlapping deploys run one after the other.
const LOCK_ID = 7_142_026_001;
const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const WEAK_SSL = new Set(["disable", "allow", "prefer", "no-verify"]);

/**
 * How to reach the database as the owner. A local database needs nothing extra. A remote one (Supabase)
 * must prove who it is: pass its CA certificate (MIGRATION_DATABASE_CA, PEM text) or a URL with
 * sslmode=verify-full. A URL that turns certificate checks off is refused, so the owner password can't
 * be sent to an impostor.
 */
export function connectionConfig(url: string, ca?: string): ClientConfig {
  const u = new URL(url);
  if (LOCAL.has(u.hostname)) return { connectionString: url };
  const mode = u.searchParams.get("sslmode");
  if (mode && WEAK_SSL.has(mode))
    throw new Error(`sslmode=${mode} skips the database's certificate check. Remove it and set MIGRATION_DATABASE_CA.`);
  if (ca?.trim()) {
    // A sslmode in the URL would replace the ssl settings below, so the CA decides instead.
    u.searchParams.delete("sslmode");
    u.searchParams.delete("uselibpqcompat");
    return { connectionString: u.toString().replace(/\?$/, ""), ssl: { ca, rejectUnauthorized: true } };
  }
  if (mode === "verify-full") return { connectionString: url };
  throw new Error(
    `${u.hostname} is not a local database. Set MIGRATION_DATABASE_CA to its CA certificate (Supabase: Database settings, SSL configuration) so the connection is checked.`,
  );
}

/**
 * Applies the migrations folder in order, once each, as the owner role. Each file runs in its own
 * transaction, so a failing file leaves nothing behind and stops the run. Safe to start twice at once.
 */
export async function migrate(ownerUrl: string, opts: { ca?: string; dir?: string } = {}): Promise<string[]> {
  const dir = opts.dir ?? DIR;
  const c = new Client(connectionConfig(ownerUrl, opts.ca));
  await c.connect();
  const applied: string[] = [];
  try {
    await c.query("select pg_advisory_lock($1)", [LOCK_ID]);
    await c.query(
      "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const done = new Set(
      (await c.query("select name from public.schema_migrations")).rows.map((r) => r.name as string),
    );
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      const sql = readFileSync(path.join(dir, file), "utf8");
      await c.query("begin");
      try {
        await c.query(sql);
        await c.query("insert into public.schema_migrations(name) values ($1)", [file]);
        await c.query("commit");
        applied.push(file);
      } catch (e) {
        await c.query("rollback");
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    // Ending the session releases the lock too; this just makes it explicit.
    await c.query("select pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    await c.end();
  }
  return applied;
}

if (require.main === module) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set");
  const ca = process.env.MIGRATION_DATABASE_CA;
  migrate(url, { ca })
    .then(async (a) => {
      console.log(a.length ? `Applied: ${a.join(", ")}` : "Up to date");
      // The database verifies the signed request context with this key (see 0001). Keep it in sync with the app's.
      if (process.env.CONTEXT_SIGNING_KEY) {
        const { installContextKey } = await import("./context-key");
        await installContextKey(url, process.env.CONTEXT_SIGNING_KEY, ca);
        console.log("Context signing key installed");
      }
    })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
