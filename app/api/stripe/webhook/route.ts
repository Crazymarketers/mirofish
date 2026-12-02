import { handleStripeEvent, verifyWebhook } from "@/modules/billing/stripe";

/**
 * Stripe's webhook. The signature is checked against the raw body with STRIPE_WEBHOOK_SECRET before
 * anything is read; each event is claimed once, so Stripe's retries do nothing twice.
 */
export async function POST(req: Request) {
  const body = await req.text();
  if (body.length > 1_000_000) return new Response("Too large", { status: 413 });
  let event;
  try {
    event = await verifyWebhook(body, req.headers.get("stripe-signature"));
  } catch {
    return new Response("Bad signature", { status: 400 });
  }
  try {
    const outcome = await handleStripeEvent(event);
    return Response.json({ received: true, outcome });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "stripe webhook failed", type: event.type, id: event.id, error: (e as Error).message }));
    return new Response("Try again", { status: 500 });
  }
}
