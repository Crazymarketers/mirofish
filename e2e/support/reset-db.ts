/**
 * Runs before the app starts: a fresh e2e database with every migration, the context signing key and the
 * price book (plans and the contact lookup price). No people and no businesses: the tests create those
 * through the app, starting with the first super admin on /setup.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { bootstrap } from "../../shared/db/bootstrap";
import { migrate } from "../../shared/db/migrate";
import { installContextKey } from "../../shared/db/context-key";
import { E2E, ownerUrl } from "./env";

async function main() {
  // This drops and rebuilds a database, so it only ever runs against a Postgres on this machine.
  const host = new URL(E2E.superuserUrl).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host) && process.env.E2E_ALLOW_REMOTE_DB !== "1")
    throw new Error(`Refusing to reset a database on ${host}. End-to-end tests run against a local Postgres only.`);
  await bootstrap({ superuserUrl: E2E.superuserUrl, database: E2E.database, ownerPassword: E2E.ownerPassword, appPassword: E2E.appPassword, dropExisting: true });
  await migrate(ownerUrl);
  await installContextKey(ownerUrl, E2E.contextKey);
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query("insert into admin.price_book(version, unit_price_cents, note, starts, published_at) values (1, 10, 'e2e', 'now', now())");
    for (const [key, name, cents, seats, credits, sort] of [["starter", "Starter", 9900, 15, 1000, 0], ["growth", "Growth", 49900, 75, 6000, 1]] as const)
      await c.query("insert into admin.plans(key, name, price_cents, seats_included, credits_included, version, published_at, sort) values ($1,$2,$3,$4,$5,1,now(),$6)", [key, name, cents, seats, credits, sort]);
    await c.query("insert into admin.operation_prices(version, key, name, description, credits, partner_cost_cents, sort) values (1,'lookup','Contact lookup','One verified email and phone',2,9,0)");
  } finally {
    await c.end();
  }
  mkdirSync(path.dirname(E2E.outbox), { recursive: true });
  writeFileSync(E2E.outbox, "", { mode: 0o600 });
  console.log(`[e2e] database ${E2E.database} is ready`);
}

main().catch((e) => { console.error(e); process.exit(1); });
