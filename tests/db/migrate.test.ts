import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { migrate, connectionConfig } from "@/shared/db/migrate";

// Deploys run migrations automatically, so two runs can overlap and a bad file must never half-apply.
// This file uses its own scratch database and its own migrations folder, never the real ones.
const SU = process.env.TEST_SUPERUSER_URL ?? "postgres://postgres@localhost:54329/postgres";
const host = new URL(SU).host;
const DB = "proveandlaunch_test_migrate";
const url = `postgres://postgres@${host}/${DB}`;
let dir: string;

async function q<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try { return (await c.query(sql)).rows as T[]; } finally { await c.end(); }
}

beforeAll(async () => {
  const su = new Client({ connectionString: SU });
  await su.connect();
  await su.query(`drop database if exists ${DB} with (force)`);
  await su.query(`create database ${DB}`);
  await su.end();
  dir = mkdtempSync(path.join(tmpdir(), "migrations-"));
  // Slow on purpose, so a second run overlaps the first.
  writeFileSync(path.join(dir, "0001_a.sql"), "select pg_sleep(0.5); create table t1(id int);");
  writeFileSync(path.join(dir, "0002_b.sql"), "create table t2(id int);");
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("migrate", () => {
  it("applies each file once when two deploys run at the same moment", async () => {
    const [a, b] = await Promise.all([migrate(url, { dir }), migrate(url, { dir })]);
    expect([...a, ...b].sort()).toEqual(["0001_a.sql", "0002_b.sql"]);
    const rows = await q<{ name: string }>("select name from public.schema_migrations order by name");
    expect(rows.map((r) => r.name)).toEqual(["0001_a.sql", "0002_b.sql"]);
  });

  it("does nothing the second time", async () => {
    expect(await migrate(url, { dir })).toEqual([]);
  });

  it("rolls back a failing file completely and stops there", async () => {
    writeFileSync(path.join(dir, "0003_bad.sql"), "create table t3(id int); select * from no_such_table;");
    writeFileSync(path.join(dir, "0004_after.sql"), "create table t4(id int);");
    await expect(migrate(url, { dir })).rejects.toThrow(/0003_bad\.sql failed/);
    const tables = await q<{ t: string }>("select tablename as t from pg_tables where tablename in ('t3','t4')");
    expect(tables).toEqual([]);
    const rows = await q("select 1 from public.schema_migrations where name in ('0003_bad.sql','0004_after.sql')");
    expect(rows).toEqual([]);
  });
});

describe("connectionConfig", () => {
  const remote = "postgres://proveandlaunch_owner.abc:pw@aws-1-us-west-2.pooler.supabase.com:5432/postgres";

  it("connects to a local database without TLS", () => {
    expect(connectionConfig("postgres://postgres@localhost:54329/x")).toEqual({ connectionString: "postgres://postgres@localhost:54329/x" });
  });

  it("refuses a remote database without a certificate to check it against", () => {
    expect(() => connectionConfig(remote)).toThrow(/MIGRATION_DATABASE_CA/);
  });

  it("checks a remote database's certificate against the given CA", () => {
    const ca = "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----";
    expect(connectionConfig(remote, ca)).toEqual({ connectionString: remote, ssl: { ca, rejectUnauthorized: true } });
  });

  it("accepts a remote URL that already asks for full verification", () => {
    const u = `${remote}?sslmode=verify-full`;
    expect(connectionConfig(u)).toEqual({ connectionString: u });
  });

  it("refuses a URL that turns certificate checks off", () => {
    expect(() => connectionConfig(`${remote}?sslmode=no-verify`, "ca")).toThrow(/certificate/);
  });
});
