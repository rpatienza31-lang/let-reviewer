import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { methodName, peso } from "./format";

/**
 * Email the shop owner(s) that a GCash / PalawanPay payment is waiting to be checked.
 * Needs RESEND_API_KEY, RECEIPT_FROM_EMAIL and PAYMENT_ALERT_EMAIL (comma-separated). Never throws.
 */
export async function alertAdminsOfManualPayment(paymentId: string, base: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RECEIPT_FROM_EMAIL;
  const to = (process.env.PAYMENT_ALERT_EMAIL ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !from || to.length === 0) return;
  try {
    const db = createAdminClient();
    const { data: p } = await db
      .from("payments")
      .select("amount_centavos, method, reference_no, plans(name)")
      .eq("id", paymentId)
      .maybeSingle<{ amount_centavos: number; method: string | null; reference_no: string | null; plans: { name: string } | null }>();
    if (!p) return;
    const subject = `Payment to check: ${peso(p.amount_centavos)} by ${methodName(p.method)}`;
    const text = [
      `A buyer says they paid ${peso(p.amount_centavos)} by ${methodName(p.method)} for ${p.plans?.name ?? "a plan"}.`,
      `Reference number: ${p.reference_no ?? "—"}`,
      "",
      `Check it in your ${methodName(p.method)} transaction history, then approve or reject it here:`,
      `${base}/admin/payments`,
    ].join("\n");
    const apiBase = (process.env.RESEND_API_BASE || "https://api.resend.com").replace(/\/$/, "");
    const res = await fetch(`${apiBase}/emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `manual-alert-${paymentId}` },
      body: JSON.stringify({ from, to, subject, text }),
    });
    if (!res.ok) console.error("Payment alert email failed", res.status);
  } catch (e) {
    console.error("Payment alert email failed", e);
  }
}
