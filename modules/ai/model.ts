import type { Task } from "./schemas";
import type { Facts } from "./context";
import { mockModel } from "./adapters/mock";
import { anthropicModel } from "./adapters/anthropic";

/**
 * The assistant's model port. One adapter per provider; the rest of the app only sees "demo" or "live",
 * never a provider name. The prompt is already guarded; `facts` are the same cleaned sources, for the demo writer.
 */
export type ModelRequest = { task: Task; prompt: { system: string; user: string }; facts: Facts };
export interface AssistantModel {
  engine: "demo" | "live";
  generate(r: ModelRequest): Promise<unknown>;
}

/** Live only when switched on and a key is set on the server (a Worker secret). Otherwise the demo writer, which needs no network. */
export function modelFromEnv(env: Record<string, string | undefined> = process.env): AssistantModel {
  if (env.AI_ADAPTER === "live" && env.ANTHROPIC_API_KEY) return anthropicModel({ apiKey: env.ANTHROPIC_API_KEY, model: env.AI_MODEL || undefined });
  return mockModel;
}

let override: AssistantModel | null = null;
/** Tests only: swap the model. */
export function setModelForTests(m: AssistantModel | null) { override = m; }
export const currentModel = (): AssistantModel => override ?? modelFromEnv();
