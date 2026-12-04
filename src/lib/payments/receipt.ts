// Receipt content (shared by the email and the in-app receipt page) and sending it by email.
import { APP } from "@/config/app";
import { accessUntil, methodName, peso } from "./format";

export type ReceiptData = {
  receiptNo: string;
  paidAt: string;
  email: string;
  planName: string;
  majors: string[];
  listPrice: number;
  discount: number;
  promoCode: string | null;
  total: number;
  method: string | null;
  accessEnds: string | null;
  url: string;
};

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric" });

export function receiptLines(r: ReceiptData): [string, string][] {
  return [
    ["Receipt no.", r.receiptNo],
    ["Date", fmtDate(r.paidAt)],
    ["Plan", r.majors.length ? `${r.planName} (${r.majors.join(", ")})` : r.planName],
    ["Price", peso(r.listPrice)],
    ...(r.discount > 0 ? ([[`Discount${r.promoCode ? ` (${r.promoCode})` : ""}`, `−${peso(r.discount)}`]] as [string, string][]) : []),
    ["Total paid", peso(r.total)],
    ["Paid with", methodName(r.method)],
    ...(r.accessEnds ? ([["Access until", accessUntil(r.accessEnds)]] as [string, string][]) : []),
  ];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function receiptEmail(r: ReceiptData) {
  const rows = receiptLines(r);
  const subject = `Your ${APP.name} receipt (${r.receiptNo})`;
  const text = [
    `Salamat! Your payment for ${APP.name} is confirmed.`,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    `View or print this receipt: ${r.url}`,
    "",
    `${APP.owner}`,
    "This is a payment acknowledgement, not an official receipt (BIR).",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#121a33;max-width:520px;margin:auto;padding:16px">
<h1 style="color:#0038A8;font-size:20px">${esc(APP.name)}</h1>
<p>Salamat! Your payment is confirmed and full access is unlocked.</p>
<table style="border-collapse:collapse;width:100%">${rows
    .map(([k, v]) => `<tr><td style="padding:6px 0;color:#55607a">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${esc(v)}</td></tr>`)
    .join("")}</table>
<p><a href="${esc(r.url)}" style="color:#0038A8">View or print this receipt</a></p>
<p style="color:#55607a;font-size:12px">${esc(APP.owner)}<br>This is a payment acknowledgement, not an official receipt (BIR).</p>
</body></html>`;
  return { subject, text, html };
}

/** Send the receipt with Resend. Returns false (and logs) when email isn't configured or fails. */
export async function sendReceiptEmail(r: ReceiptData): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RECEIPT_FROM_EMAIL;
  if (!key || !from) {
    console.warn("Receipt email skipped: RESEND_API_KEY / RECEIPT_FROM_EMAIL not set.");
    return false;
  }
  const base = (process.env.RESEND_API_BASE || "https://api.resend.com").replace(/\/$/, "");
  const { subject, text, html } = receiptEmail(r);
  try {
    const res = await fetch(`${base}/emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `receipt-${r.receiptNo}` },
      body: JSON.stringify({ from, to: [r.email], subject, text, html }),
    });
    if (!res.ok) console.error("Receipt email failed", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (e) {
    console.error("Receipt email failed", e);
    return false;
  }
}
