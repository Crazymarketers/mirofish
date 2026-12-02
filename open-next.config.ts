import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page renders per request behind a session, so there is no incremental cache to store.
export default defineCloudflareConfig({});
