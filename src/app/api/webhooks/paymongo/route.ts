import { after, NextResponse, type NextRequest } from "next/server";
import { paymongoConfig } from "@/lib/payments/paymongo";
import { parseEvent, verifySignature } from "@/lib/payments/webhook";
import { emailReceipt } from "@/lib/payments/receipt-data";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ok = (extra: Record<string, unknown> = {}) => NextResponse.json({ received: true, ...extra });

/**
 * PayMongo webhook. The ONLY place access is granted for a payment.
 * 1. Verify Paymongo-Signature on the raw body (before parsing).
 * 2. Apply the event in one database transaction (idempotent on event id and payment state).
 * 3. Answer 2xx fast (also for events we don't handle); 5xx only when PayMongo should retry.
 */
export async function POST(request: NextRequest) {
  const cfg = paymongoConfig();
  const raw = await request.text();
  if (!verifySignature({ header: request.headers.get("paymongo-signature"), rawBody: raw, secret: cfg.webhookSecret, livemode: cfg.livemode })) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return ok({ ignored: "unreadable body" });
  }
  const event = parseEvent(body);
  if (event.kind !== "other" && event.livemode !== null && event.livemode !== cfg.livemode) {
    return ok({ ignored: "other mode" });
  }

  const db = createAdminClient();
  if (event.kind === "checkout_paid") {
    if (!event.paymentId || !UUID.test(event.paymentId)) return ok({ ignored: "not ours" });
    const { data, error } = await db.rpc("apply_paid_checkout", {
      p_event_id: event.eventId,
      p_event_type: event.type,
      p_payload: body,
      p_payment_id: event.paymentId,
      p_checkout_id: event.checkoutId,
      p_provider_payment_id: event.providerPaymentId,
      p_amount: event.amount,
      p_method: event.method,
    });
    if (error) {
      console.error("apply_paid_checkout failed", error.message);
      return NextResponse.json({ error: "temporary failure" }, { status: 500 });
    }
    if (data !== "granted" && data !== "duplicate" && data !== "already_paid") console.warn("PayMongo webhook not applied:", data, event.checkoutId);
    if (data === "granted") {
      const base = request.nextUrl.origin;
      after(() => emailReceipt(event.paymentId!, process.env.NEXT_PUBLIC_SITE_URL || base));
    }
    return ok({ result: data });
  }

  if (event.kind === "refund") {
    const { data, error } = await db.rpc("apply_refund_event", {
      p_event_id: event.eventId,
      p_payload: body,
      p_provider_payment_id: event.providerPaymentId,
      p_amount: event.amount,
      p_status: event.status,
    });
    if (error) {
      console.error("apply_refund_event failed", error.message);
      return NextResponse.json({ error: "temporary failure" }, { status: 500 });
    }
    return ok({ result: data });
  }

  return ok({ ignored: event.type ?? "unknown" });
}
