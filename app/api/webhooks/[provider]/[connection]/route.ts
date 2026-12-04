import { receiveWebhook } from "@/modules/integrations";

/** Webhooks from an account a business connected. The last path segment is that account's private webhook address. */
export async function POST(req: Request, ctx: { params: Promise<{ provider: string; connection: string }> }) {
  const { provider, connection } = await ctx.params;
  const raw = await req.text();
  const r = await receiveWebhook({ providerKey: provider, connectionToken: connection, raw, headers: req.headers }).catch((e: Error) => {
    console.error(JSON.stringify({ level: "error", msg: "webhook failed", provider: provider.slice(0, 60), error: e.message.slice(0, 200) }));
    return { status: 500 as const };
  });
  // Content-Type is sent even with no body: RingCentral rejects an address check without it.
  return new Response(null, { status: r.status, headers: "headers" in r && r.headers ? { ...r.headers, "content-type": "application/json" } : undefined });
}
