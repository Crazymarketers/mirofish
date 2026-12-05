/** Why a provider call failed. Shared by the runtime and every adapter (kept apart so adapters never import the runtime). */
export type FailureKind = "auth" | "rate_limited" | "timeout" | "server" | "bad_request" | "network" | "circuit_open" | "unsupported";
export class ProviderError extends Error {
  constructor(public kind: FailureKind, message: string, public retryAfterMs?: number) { super(message); }
}
