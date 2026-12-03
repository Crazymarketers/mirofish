import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { backup, type Manifest } from "@/scripts/backup/backup";
import { verifyRestore } from "@/scripts/backup/verify-restore";
import { makeTenant } from "../helpers/fixtures";

/**
 * The daily backup and its restore check (.github/workflows/backup.yml) against the test database:
 * dump in one snapshot, restore into a scratch database on the same server, and prove rows, migrations and RLS match.
 */
const SU = process.env.TEST_SUPERUSER_URL ?? "postgres://postgres@localhost:54329/postgres";
const host = new URL(SU).host;
const OWNER_URL = `postgres://proveandlaunch_owner:owner-test-pw@${host}/proveandlaunch_test`;

// pg_dump must be at least the server's major version; skip (and say so) where the machine's client is older.
function clientOk(): boolean {
  try {
    const v = Number(/(\d+)/.exec(execFileSync("pg_dump", ["--version"]).toString())?.[1]);
    const s = Number(execFileSync("psql", [SU, "-tAc", "show server_version_num"]).toString().trim()) / 10000;
    return v >= Math.floor(s);
  } catch { return false; }
}
const ok = clientOk();
if (!ok) console.warn("backup tests skipped: pg_dump missing or older than the server");

describe.skipIf(!ok)("daily backup and restore check", () => {
  let dir: string;
  let manifest: Manifest;
  beforeAll(async () => {
    await makeTenant("Backup Test Co"); // at least one business row to protect
    dir = mkdtempSync(path.join(tmpdir(), "backup-"));
    manifest = await backup(OWNER_URL, dir);
  }, 120_000);

  it("captures every migration and every app table with its row count and RLS flags", () => {
    expect(manifest.migrations.length).toBeGreaterThanOrEqual(17);
    expect(manifest.tables["identity.tenants"].rows).toBeGreaterThan(0);
    expect(manifest.tables["identity.tenants"]).toMatchObject({ rls: true, force: true });
    expect(Object.keys(manifest.tables).some((t) => t.startsWith("sales."))).toBe(true);
  });

  it("restores into a scratch database with identical rows, migrations and working RLS", async () => {
    const r = await verifyRestore(SU, dir);
    expect(r.problems).toEqual([]);
    expect(r.tables).toBe(Object.keys(manifest.tables).length);
    expect(r.migrations).toBe(manifest.migrations.length);
  }, 120_000);

  it("fails the check when the backup doesn't match what was there", async () => {
    const bad = mkdtempSync(path.join(tmpdir(), "backup-bad-"));
    execFileSync("cp", [path.join(dir, "db.dump"), bad]);
    const m = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
    m.tables["identity.tenants"].rows += 1;
    m.migrations.push("9999_missing.sql");
    m.tables["identity.users"] = { ...m.tables["identity.users"], force: !m.tables["identity.users"].force };
    writeFileSync(path.join(bad, "manifest.json"), JSON.stringify(m));
    const r = await verifyRestore(SU, bad);
    expect(r.problems.join("\n")).toMatch(/identity\.tenants: \d+ rows, backup had \d+/);
    expect(r.problems.join("\n")).toMatch(/migrations differ/);
    expect(r.problems.join("\n")).toMatch(/identity\.users: row-level security changed/);
  }, 120_000);

  it("refuses to restore into the live database", async () => {
    await expect(verifyRestore("postgres://postgres:x@aws-1-us-west-2.pooler.supabase.com:5432/postgres", dir)).rejects.toThrow(/live database/);
  });
});
