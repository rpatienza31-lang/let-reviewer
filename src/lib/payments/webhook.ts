// PayMongo webhook helpers: signature check and event parsing. Pure (node:crypto only), unit-tested.
// Format and rules: docs/paymongo-notes.md.
import { createHmac, timingSafeEqual } from "node:crypto";

export type SignatureParts = { t: string; te: string; li: string };

export function parseSignatureHeader(header: string | null | undefined): SignatureParts | null {
  if (!header) return null;
  const parts: Record<string, string> = {};
  for (const piece of header.split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
  if (!parts.t || !/^\d+$/.test(parts.t)) return null;
  return { t: parts.t, te: parts.te ?? "", li: parts.li ?? "" };
}

export function computeSignature(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/**
 * Verify the `Paymongo-Signature` header against the raw body. `livemode` picks which signature to
 * compare: `li` for live, `te` for test (decided by our own key, so the body need not be parsed first).
 */
export function verifySignature(opts: { header: string | null | undefined; rawBody: string; secret: string; livemode: boolean }): boolean {
  const parts = parseSignatureHeader(opts.header);
  if (!parts || !opts.secret) return false;
  const given = opts.livemode ? parts.li : parts.te;
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = computeSignature(opts.secret, parts.t, opts.rawBody);
  return timingSafeEqual(Buffer.from(given.toLowerCase(), "hex"), Buffer.from(expected, "hex"));
}

export type ParsedEvent =
  | { kind: "checkout_paid"; eventId: string; type: string; livemode: boolean | null; checkoutId: string; paymentId: string | null; providerPaymentId: string | null; amount: number | null; method: string | null }
  | { kind: "refund"; eventId: string; type: string; livemode: boolean | null; providerPaymentId: string | null; amount: number | null; status: string | null }
  | { kind: "other"; eventId: string | null; type: string | null };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Read an event body. PayMongo documents two envelopes; both are accepted:
 *   A: { data: { id: "evt_…", attributes: { type, livemode, data: <resource> } } }
 *   B: { data: { type, livemode, data: <resource> } }  (no event id: one is derived from the resource)
 */
export function parseEvent(body: unknown): ParsedEvent {
  const data = obj(obj(body).data);
  const attrs = obj(data.attributes);
  const envelope = str(attrs.type) ? attrs : data; // A or B
  const type = str(envelope.type);
  const livemode = typeof envelope.livemode === "boolean" ? envelope.livemode : null;
  const resource = obj(envelope.data);
  const resourceId = str(resource.id);
  const eventId = str(data.id)?.startsWith("evt_") ? str(data.id) : type && resourceId ? `${type}:${resourceId}` : null;

  if (type === "checkout_session.payment.paid" && eventId && resourceId) {
    const r = obj(resource.attributes);
    const metadata = obj(r.metadata);
    const payments = Array.isArray(r.payments) ? r.payments.map(obj) : [];
    const paid = payments.find((p) => obj(p.attributes).status === "paid");
    const pa = obj(paid?.attributes);
    return {
      kind: "checkout_paid",
      eventId,
      type,
      livemode,
      checkoutId: resourceId,
      paymentId: str(metadata.payment_id) ?? str(r.reference_number),
      providerPaymentId: str(paid?.id),
      amount: num(pa.amount),
      method: str(obj(pa.source).type) ?? str(obj(obj(pa.payment_method_details)).type),
    };
  }
  if (type === "payment.refund.updated" && eventId) {
    // The resource is the refund itself (sample payloads show it bare or wrapped).
    const refund = resource.type === "refund" ? resource : obj(body).type === "refund" ? obj(body) : resource;
    const ra = obj(refund.attributes);
    return { kind: "refund", eventId, type, livemode, providerPaymentId: str(ra.payment_id), amount: num(ra.amount), status: str(ra.status) };
  }
  return { kind: "other", eventId, type };
}
