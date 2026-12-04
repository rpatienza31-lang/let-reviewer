"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { APP } from "@/config/app";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { accessUntil, peso } from "@/lib/payments/format";
import { createCheckoutSession, PaymentProviderError } from "@/lib/payments/paymongo";
import { emailReceipt } from "@/lib/payments/receipt-data";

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

/** Start buying: record the pending payment (priced in the database), open PayMongo, redirect there. */
export async function startCheckout(_prev: BuyState, form: FormData): Promise<BuyState> {
  const plan = clean(form.get("plan"));
  const major = clean(form.get("major")) || null;
  const promo = clean(form.get("promo")) || null;
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect("/login?next=/unlock");

  const { data: started, error } = await supabase
    .rpc("start_purchase", { p_plan_id: plan, p_major: major, p_promo_code: promo })
    .single<{ payment_id: string; total: number; status: "pending" | "granted" }>();
  if (error || !started) return { error: friendly(error?.message) };

  const base = await siteUrl();
  if (started.status === "granted") {
    after(() => emailReceipt(started.payment_id, base));
    redirect(`/unlock/success?payment=${started.payment_id}`);
  }

  const [{ data: planRow }, { data: majorRow }, { data: end }] = await Promise.all([
    supabase.from("plans").select("name").eq("id", plan).single<{ name: string }>(),
    major ? supabase.from("majors").select("name").eq("id", major).single<{ name: string }>() : Promise.resolve({ data: null }),
    supabase.rpc("plan_access_end", { p_plan_id: plan }),
  ]);
  const { data: profile } = await supabase.from("profiles").select("email, major_id, majors(name)").eq("id", claims.claims.sub).single<{ email: string | null; majors: { name: string } | null }>();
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

export type PaymentStatus = { status: "pending" | "paid" | "failed" | "refunded" | "missing"; amount?: string };

/** For the success page: has the webhook confirmed this payment yet? (Own payments only, via RLS.) */
export async function getPaymentStatus(paymentId: string): Promise<PaymentStatus> {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return { status: "missing" };
  const supabase = await createClient();
  const { data } = await supabase.from("payments").select("status, amount_centavos").eq("id", paymentId).maybeSingle<{ status: PaymentStatus["status"]; amount_centavos: number }>();
  return data ? { status: data.status, amount: peso(data.amount_centavos) } : { status: "missing" };
}

/** Database messages written for members pass through; anything else gets a generic line. */
function friendly(message?: string): string {
  if (message && /^[A-Z][^\n]{5,120}[.!]$/.test(message) && !/violates|constraint|relation|function|column/i.test(message)) return message;
  return "Something went wrong. Please try again.";
}
