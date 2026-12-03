/** Playwright's web server: reset the e2e database, then run the app with the e2e environment. */
import { execFileSync, spawn } from "node:child_process";
import { E2E, serverEnv } from "./env";

const env = { ...process.env, ...serverEnv() };
execFileSync("npx", ["tsx", "e2e/support/reset-db.ts"], { stdio: "inherit", env });
const child = spawn("npx", ["next", "dev", "-p", String(E2E.port)], { stdio: "inherit", env });
const stop = () => child.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", (code) => process.exit(code ?? 0));
