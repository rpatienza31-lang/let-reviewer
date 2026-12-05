"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { APP } from "@/config/app";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { accessUntil, peso } from "@/lib/payments/format";
import { createCheckoutSession, PaymentProviderError } from "@/lib/payments/paymongo";
import { emailReceipt } from "@/lib/payments/receipt-data";
import { alertAdminsOfManualPayment } from "@/lib/payments/alerts";
import { isValidReference, isWallet, normalizeReference, sniffImage } from "@/lib/payments/manual";
import { PROOF_MAX_BYTES } from "@/lib/payments/proof-limits";

export type QuoteState = { code?: string; total?: number; discount?: number; error?: string } | null;
export type BuyState = { error?: string } | null;

const clean = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim().slice(0, 40) : "");

/** Check a promo code and show the new total (the real price is computed again at checkout). */
export async function quotePromo(_prev: QuoteState, form: FormData): Promise<QuoteState> {
  const plan = clean(form.get("plan"));
  const code = clean(form.get("promo_try"));
  if (!code) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("quote_plan", { p_plan_id: plan, p_promo_code: code }).single<{ total: number; discount: number; promo_code: string }>();
  if (error || !data) return { error: friendly(error?.message) };
  return { code: data.promo_code, total: data.total, discount: data.discount };
}

/** Record a pending payment, priced in the database. A 100% promo unlocks at once (and redirects). */
async function beginPurchase(form: FormData) {
  const plan = clean(form.get("plan"));
  const major = clean(form.get("major")) || null;
  const promo = clean(form.get("promo")) || null;
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect("/login?next=/unlock");

  const { data: started, error } = await supabase
    .rpc("start_purchase", { p_plan_id: plan, p_major: major, p_promo_code: promo })
    .single<{ payment_id: string; total: number; status: "pending" | "granted" }>();
  if (error || !started) return { error: friendly(error?.message) } as const;

  const base = await siteUrl();
  if (started.status === "granted") {
    after(() => emailReceipt(started.payment_id, base));
    redirect(`/unlock/success?payment=${started.payment_id}`);
  }
  return { supabase, uid: claims.claims.sub, plan, major, started, base } as const;
}

/** Pay by scanning our GCash / PalawanPay QR code: record the payment, then show the QR page. */
export async function startQrPayment(_prev: BuyState, form: FormData): Promise<BuyState> {
  const begun = await beginPurchase(form);
  if ("error" in begun) return { error: begun.error };
  redirect(`/unlock/pay?payment=${begun.started.payment_id}`);
}

export type SubmitState = { error?: string } | null;

/** The buyer paid our QR code and sends the wallet's reference number for us to check. */
export async function submitQrPayment(_prev: SubmitState, form: FormData): Promise<SubmitState> {
  const paymentId = clean(form.get("payment"));
  const wallet = clean(form.get("wallet"));
  const reference = normalizeReference(typeof form.get("reference") === "string" ? (form.get("reference") as string).slice(0, 60) : "");
  const payer = typeof form.get("payer") === "string" ? (form.get("payer") as string).trim().slice(0, 80) : "";
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return { error: "Payment not found." };
  if (!isWallet(wallet)) return { error: "Choose GCash or PalawanPay." };
  if (!isValidReference(reference)) return { error: "Enter the reference number exactly as shown on your receipt." };
  // The receipt screenshot (already shrunk in the browser), if one was attached.
  let proof: { base64: string; mime: string } | null = null;
  const file = form.get("proof");
  if (file instanceof File && file.size > 0) {
    if (file.size > PROOF_MAX_BYTES) return { error: "That picture is too big. Please attach a screenshot." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(bytes);
    if (!mime) return { error: "That picture could not be read. Please attach a PNG or JPG screenshot." };
    proof = { base64: Buffer.from(bytes).toString("base64"), mime };
  }
  const ocr = normalizeReference(typeof form.get("ocr") === "string" ? (form.get("ocr") as string).slice(0, 60) : "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_manual_payment", {
    p_payment_id: paymentId, p_wallet: wallet, p_reference: reference, p_payer_name: payer || null,
    p_proof_base64: proof?.base64 ?? null, p_proof_mime: proof?.mime ?? null,
    p_ocr_reference: proof && isValidReference(ocr) ? ocr : null,
  });
  if (error) return { error: friendly(error.message) };
  const base = await siteUrl();
  after(() => alertAdminsOfManualPayment(paymentId, base));
  redirect(`/unlock/success?payment=${paymentId}`);
}

/** Start buying: record the pending payment (priced in the database), open PayMongo, redirect there. */
export async function startCheckout(_prev: BuyState, form: FormData): Promise<BuyState> {
  const begun = await beginPurchase(form);
  if ("error" in begun) return { error: begun.error };
  const { supabase, uid, plan, major, started, base } = begun;

  const [{ data: planRow }, { data: majorRow }, { data: end }] = await Promise.all([
    supabase.from("plans").select("name").eq("id", plan).single<{ name: string }>(),
    major ? supabase.from("majors").select("name").eq("id", major).single<{ name: string }>() : Promise.resolve({ data: null }),
    supabase.rpc("plan_access_end", { p_plan_id: plan }),
  ]);
  const { data: profile } = await supabase.from("profiles").select("email, major_id, majors(name)").eq("id", uid).single<{ email: string | null; majors: { name: string } | null }>();
  const majorName = majorRow?.name ?? (plan === "bsed-full" ? profile?.majors?.name : undefined);

  let checkoutUrl: string;
  try {
    const session = await createCheckoutSession({
      paymentId: started.payment_id,
      amountCentavos: started.total,
      itemName: `${APP.name}: ${planRow?.name ?? plan}${majorName ? ` (${majorName})` : ""}`,
      itemDescription: typeof end === "string" ? `Full access until ${accessUntil(end)}` : "Full access",
      email: profile?.email ?? null,
      successUrl: `${base}/unlock/success?payment=${started.payment_id}`,
      cancelUrl: `${base}/unlock?cancelled=1`,
    });
    const { error: attachError } = await supabase.rpc("attach_checkout", { p_payment_id: started.payment_id, p_checkout_id: session.id, p_checkout_url: session.checkoutUrl });
    if (attachError) throw new PaymentProviderError("We couldn’t open the payment page. Please try again.");
    checkoutUrl = session.checkoutUrl;
  } catch (e) {
    return { error: e instanceof PaymentProviderError ? e.message : "We couldn’t open the payment page. Please try again." };
  }
  redirect(checkoutUrl);
}

export type PaymentStatus = {
  status: "pending" | "paid" | "failed" | "refunded" | "missing";
  amount?: string;
  /** Manual QR payment that is waiting for us to check it. */
  manual?: boolean;
  rejectReason?: string | null;
};

/** For the success page: has the payment been confirmed yet? (Own payments only, via RLS.) */
export async function getPaymentStatus(paymentId: string): Promise<PaymentStatus> {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return { status: "missing" };
  const supabase = await createClient();
  const { data } = await supabase
    .from("payments")
    .select("status, amount_centavos, provider, submitted_at, reject_reason")
    .eq("id", paymentId)
    .maybeSingle<{ status: PaymentStatus["status"]; amount_centavos: number; provider: string; submitted_at: string | null; reject_reason: string | null }>();
  if (!data) return { status: "missing" };
  return { status: data.status, amount: peso(data.amount_centavos), manual: data.provider === "manual", rejectReason: data.reject_reason };
}

/** Database messages written for members pass through; anything else gets a generic line. */
function friendly(message?: string): string {
  if (message && /^[A-Z][^\n]{5,120}[.!]$/.test(message) && !/violates|constraint|relation|function|column/i.test(message)) return message;
  return "Something went wrong. Please try again.";
}
