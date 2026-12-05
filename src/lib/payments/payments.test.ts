import { describe, expect, it } from "vitest";
import { computeSignature, parseEvent, parseSignatureHeader, verifySignature } from "./webhook";
import { deviceLabel, peso } from "./format";
import { isValidReference, normalizeReference, sniffImage } from "./manual";

const SECRET = "whsk_test_secret";
const body = JSON.stringify({ data: { id: "evt_1", attributes: { type: "checkout_session.payment.paid", livemode: false, data: {} } } });
const t = "1767225600";
const sig = computeSignature(SECRET, t, body);

describe("verifySignature", () => {
  it("accepts a correct test-mode signature (te) on the raw body", () => {
    expect(verifySignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret: SECRET, livemode: false })).toBe(true);
  });
  it("uses li in live mode and te in test mode", () => {
    expect(verifySignature({ header: `t=${t},te=,li=${sig}`, rawBody: body, secret: SECRET, livemode: true })).toBe(true);
    expect(verifySignature({ header: `t=${t},te=,li=${sig}`, rawBody: body, secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret: SECRET, livemode: true })).toBe(false);
  });
  it("rejects a changed body, wrong secret, wrong timestamp, or missing/garbled header", () => {
    expect(verifySignature({ header: `t=${t},te=${sig},li=`, rawBody: body + " ", secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret: "other", livemode: false })).toBe(false);
    expect(verifySignature({ header: `t=1767225601,te=${sig},li=`, rawBody: body, secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: null, rawBody: body, secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: "garbage", rawBody: body, secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: `t=${t},te=xyz,li=`, rawBody: body, secret: SECRET, livemode: false })).toBe(false);
    expect(verifySignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret: "", livemode: false })).toBe(false);
  });
  it("parses the header parts", () => {
    expect(parseSignatureHeader("t=1496734173,te=abc,li=")).toEqual({ t: "1496734173", te: "abc", li: "" });
    expect(parseSignatureHeader("te=abc")).toBeNull();
  });
});

const session = {
  id: "cs_123",
  type: "checkout_session",
  attributes: {
    reference_number: "pay-uuid-ref",
    metadata: { payment_id: "11111111-1111-1111-1111-111111111111" },
    payments: [
      { id: "pay_failed", type: "payment", attributes: { amount: 59900, status: "failed", source: { type: "card" } } },
      { id: "pay_ok", type: "payment", attributes: { amount: 59900, status: "paid", source: { type: "gcash" } } },
    ],
  },
};

describe("parseEvent", () => {
  it("reads checkout_session.payment.paid (documented envelope A)", () => {
    const e = parseEvent({ data: { id: "evt_abc", type: "event", attributes: { type: "checkout_session.payment.paid", livemode: false, data: session } } });
    expect(e).toEqual({
      kind: "checkout_paid", eventId: "evt_abc", type: "checkout_session.payment.paid", livemode: false,
      checkoutId: "cs_123", paymentId: "11111111-1111-1111-1111-111111111111", providerPaymentId: "pay_ok", amount: 59900, method: "gcash",
    });
  });
  it("reads the flatter envelope B and derives an event id; falls back to reference_number", () => {
    const s2 = { ...session, attributes: { ...session.attributes, metadata: {} } };
    const e = parseEvent({ event_type: "send.webhook", data: { type: "checkout_session.payment.paid", livemode: true, data: s2 } });
    expect(e).toMatchObject({ kind: "checkout_paid", eventId: "checkout_session.payment.paid:cs_123", livemode: true, paymentId: "pay-uuid-ref" });
  });
  it("reads refund events", () => {
    const refund = { id: "ref_1", type: "refund", attributes: { amount: 59900, payment_id: "pay_ok", status: "succeeded" } };
    const e = parseEvent({ data: { id: "evt_r", attributes: { type: "payment.refund.updated", livemode: false, data: refund } } });
    expect(e).toEqual({ kind: "refund", eventId: "evt_r", type: "payment.refund.updated", livemode: false, providerPaymentId: "pay_ok", amount: 59900, status: "succeeded" });
  });
  it("other or malformed events are 'other'", () => {
    expect(parseEvent({ data: { id: "evt_z", attributes: { type: "payment.paid", data: { id: "pay_1" } } } }).kind).toBe("other");
    expect(parseEvent(null).kind).toBe("other");
    expect(parseEvent({ data: { attributes: { type: "checkout_session.payment.paid" } } }).kind).toBe("other");
  });
});

describe("format", () => {
  it("peso", () => {
    expect(peso(59900)).toBe("₱599");
    expect(peso(53910)).toBe("₱539.10");
    expect(peso(129900)).toBe("₱1,299");
  });
  it("deviceLabel", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36")).toBe("Chrome on Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36")).toBe("Samsung Internet on Android");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0")).toBe("Edge on Windows");
    expect(deviceLabel("")).toBe("Unknown device");
  });
});

describe("receipt", () => {
  const r = {
    receiptNo: "LR-2026-000001", paidAt: "2026-12-05T02:00:00Z", email: "a@b.c", planName: "BSEd Full", majors: ["English"],
    listPrice: 59900, discount: 5990, promoCode: "SAVE10", total: 53910, method: "gcash", accessEnds: "2027-04-30T16:00:00Z", url: "https://x/receipts/1",
  };
  it("lists the price breakdown and method", async () => {
    const { receiptLines, receiptEmail } = await import("./receipt");
    expect(receiptLines(r)).toEqual([
      ["Receipt no.", "LR-2026-000001"], ["Date", "December 5, 2026"], ["Plan", "BSEd Full (English)"], ["Price", "₱599"],
      ["Discount (SAVE10)", "−₱59.90"], ["Total paid", "₱539.10"], ["Paid with", "GCash"], ["Access until", "April 30, 2027"],
    ]);
    const mail = receiptEmail({ ...r, planName: "<b>x</b>" });
    expect(mail.subject).toContain("LR-2026-000001");
    expect(mail.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(mail.text).toContain("not an official receipt");
  });
});

describe("manual QR payments", () => {
  it("normalizes reference numbers like the database", () => {
    expect(normalizeReference(" 1234 5678-90123 ")).toBe("1234567890123");
    expect(normalizeReference("ab12 cd34")).toBe("AB12CD34");
  });
  it("accepts only realistic reference numbers", () => {
    expect(isValidReference("1234567890123")).toBe(true);
    expect(isValidReference("123")).toBe(false);
    expect(isValidReference("")).toBe(false);
    expect(isValidReference("X".repeat(31))).toBe(false);
  });
  it("recognizes PNG, JPEG and WebP by their bytes", () => {
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe(null);
  });
});
