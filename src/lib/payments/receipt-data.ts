import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { siteUrl } from "@/lib/site-url";
import type { ReceiptData } from "./receipt";
import { receiptEmail, sendReceiptEmail } from "./receipt";
import { createAdminClient } from "@/lib/supabase/admin";

export type PaymentRow = {
  id: string;
  user_id: string;
  plan_id: string;
  majors: string[];
  amount_centavos: number;
  list_price_centavos: number | null;
  discount_centavos: number;
  status: "pending" | "paid" | "failed" | "refunded";
  method: string | null;
  provider: string;
  receipt_no: string | null;
  paid_at: string | null;
  refunded_at: string | null;
  created_at: string;
  plans: { name: string } | null;
  promo_code: string | null;
};

export const PAYMENT_COLUMNS =
  "id, user_id, plan_id, majors, amount_centavos, list_price_centavos, discount_centavos, status, method, provider, receipt_no, paid_at, refunded_at, created_at, promo_code, plans(name)";

/** Load a payment's receipt with the given client (RLS: own payments, or the admin client). */
export async function loadReceipt(db: SupabaseClient, paymentId: string, base?: string): Promise<(ReceiptData & { status: PaymentRow["status"] }) | null> {
  const { data: p } = await db.from("payments").select(PAYMENT_COLUMNS).eq("id", paymentId).maybeSingle<PaymentRow>();
  if (!p || !p.receipt_no || !p.paid_at) return null;
  const [{ data: majors }, { data: ent }, { data: profile }] = await Promise.all([
    p.majors.length ? db.from("majors").select("id, name").in("id", p.majors) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    db.from("entitlements").select("ends_at").eq("payment_id", p.id).maybeSingle<{ ends_at: string }>(),
    db.from("profiles").select("email").eq("id", p.user_id).maybeSingle<{ email: string | null }>(),
  ]);
  const names = new Map((majors ?? []).map((m) => [m.id, m.name]));
  return {
    status: p.status,
    receiptNo: p.receipt_no,
    paidAt: p.paid_at,
    email: profile?.email ?? "",
    planName: p.plans?.name ?? p.plan_id,
    majors: p.majors.map((m) => names.get(m) ?? m),
    listPrice: p.list_price_centavos ?? p.amount_centavos,
    discount: p.discount_centavos,
    promoCode: p.promo_code,
    total: p.amount_centavos,
    method: p.method ?? (p.provider === "promo" ? "promo" : null),
    accessEnds: ent?.ends_at ?? null,
    url: `${base ?? (await siteUrl())}/receipts/${p.id}`,
  };
}

/** Email the receipt for a newly paid payment and record that it was sent. Never throws. */
export async function emailReceipt(paymentId: string, base: string): Promise<void> {
  try {
    const db = createAdminClient();
    const r = await loadReceipt(db, paymentId, base);
    if (!r?.email) return;
    if (await sendReceiptEmail(r)) await db.rpc("mark_receipt_sent", { p_payment_id: paymentId });
  } catch (e) {
    console.error("Receipt email error", e);
  }
}

export { receiptEmail };
