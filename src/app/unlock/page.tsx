import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { SiteFooter } from "@/components/site-footer";
import { getOptionalProfile, type Profile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { accessUntil, peso } from "@/lib/payments/format";
import { APP } from "@/config/app";
import { BuyForm } from "./buy-form";
import { paymongoConfig } from "@/lib/payments/paymongo";
import { WALLET_NAMES, type Wallet } from "@/lib/payments/manual";

export const metadata = { title: "Plans" };

type Plan = { id: string; name: string; description: string | null; exam_id: string | null; is_addon: boolean; price_centavos: number | null; majors_included: number };
type Entitlement = { plan_id: string; majors: string[]; ends_at: string; plans: { is_addon: boolean; exam_id: string | null } | null };

export default function UnlockPage({ searchParams }: PageProps<"/unlock">) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
        <Link href="/home" className="min-h-11 self-start py-2 font-semibold text-brand">← {APP.shortName}</Link>
        <h1 className="text-2xl font-bold">Unlock full access</h1>
        <Suspense fallback={<Skeleton lines={4} />}>
          <Plans searchParams={searchParams} />
        </Suspense>
        <section aria-label="About payment" className="flex flex-col gap-2 text-sm text-muted">
          <p>You can use your account on up to 2 devices.</p>
          <p>
            See our <Link href="/refunds" className="font-semibold text-brand underline">refund policy</Link> and{" "}
            <Link href="/terms" className="font-semibold text-brand underline">terms</Link>.
          </p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

async function Plans({ searchParams }: { searchParams: PageProps<"/unlock">["searchParams"] }) {
  const [sp, profile] = await Promise.all([searchParams, getOptionalProfile()]);
  const supabase = await createClient();
  const [{ data: plansData }, { data: majorsData }, { data: entData }, { data: end }, { data: waiting }, qrWallets] = await Promise.all([
    supabase.from("plans").select("id, name, description, exam_id, is_addon, price_centavos, majors_included").eq("is_active", true).order("sort_order"),
    supabase.from("majors").select("id, name").order("sort_order"),
    profile
      ? supabase.from("entitlements").select("plan_id, majors, ends_at, plans(is_addon, exam_id)").is("revoked_at", null).gt("ends_at", new Date().toISOString())
      : Promise.resolve({ data: [] }),
    supabase.rpc("plan_access_end", { p_plan_id: "beed-full" }),
    profile
      ? supabase.from("payments").select("id").eq("provider", "manual").eq("status", "pending").not("submitted_at", "is", null).order("submitted_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [] }),
    activeQrWallets(),
  ]);
  const online = paymongoConfig().configured;
  const plans = (plansData ?? []) as Plan[];
  const majors = (majorsData ?? []) as { id: string; name: string }[];
  const ents = (entData ?? []) as unknown as Entitlement[];
  const majorName = new Map(majors.map((m) => [m.id, m.name]));
  const base = ents.find((e) => !e.plans?.is_addon);
  const ownedMajors = new Set(ents.flatMap((e) => e.majors));

  return (
    <>
      {waiting?.[0] && (
        <p role="status" className="rounded-xl border border-border bg-surface px-4 py-3">
          ⏳ We’re checking your GCash / PalawanPay payment.{" "}
          <Link href={`/unlock/success?payment=${waiting[0].id}`} className="font-semibold text-brand underline">See status</Link>
        </p>
      )}
      {sp.cancelled && <p role="status" className="rounded-xl border border-border bg-surface px-4 py-3">Payment cancelled. You weren’t charged.</p>}
      {base ? (
        <section aria-label="Your access" className="rounded-2xl border-2 border-right bg-right/5 p-5">
          <p className="font-semibold">✓ You have full access until {accessUntil(base.ends_at)}</p>
          <p className="text-sm text-muted">
            Gen Ed, Prof Ed{ownedMajors.size ? `, ${[...ownedMajors].map((m) => majorName.get(m) ?? m).join(", ")}` : ""}
          </p>
        </section>
      ) : (
        <p className="text-muted">
          Pay once. Full access to every lesson, practice item, mock exam and flashcard for your exam
          {typeof end === "string" ? `, until ${accessUntil(end)}` : ""}.
        </p>
      )}
      <ul className="flex flex-col gap-4">
        {plans
          .filter((p) => visible(p, profile, Boolean(base)))
          .map((p) => {
            const owned = !p.is_addon && base && (p.exam_id === null || base.plans?.exam_id === p.exam_id);
            const addable = majors.filter((m) => !ownedMajors.has(m.id));
            return (
              <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">{p.name}</h2>
                    <p className="text-sm text-muted">{includes(p, profile, majorName)}</p>
                  </div>
                  <p className="shrink-0 text-xl font-bold">{p.price_centavos != null ? peso(p.price_centavos) : ""}</p>
                </div>
                {owned ? (
                  <p className="font-semibold text-right">✓ You have this plan</p>
                ) : p.price_centavos == null ? (
                  <p className="rounded-xl bg-sun/20 px-4 py-3 text-sm">Price coming soon.</p>
                ) : !profile ? (
                  <Link href="/signup" className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink">
                    Create a free account to buy
                  </Link>
                ) : !profile.exam_id ? (
                  <Link href="/onboarding" className="font-semibold text-brand underline">Choose your exam first</Link>
                ) : p.exam_id === "bsed" && !p.is_addon && !profile.major_id ? (
                  <Link href="/onboarding" className="font-semibold text-brand underline">Choose your major first</Link>
                ) : (
                  <BuyForm planId={p.id} price={p.price_centavos} majorChoices={p.is_addon ? addable : undefined} online={online} qrWallets={qrWallets} />
                )}
              </li>
            );
          })}
      </ul>
      <PaymentNotes online={online} qrWallets={qrWallets} />
      {!profile && (
        <p className="text-sm">
          Already have an account? <Link href="/login?next=/unlock" className="font-semibold text-brand underline">Sign in</Link>
        </p>
      )}
    </>
  );
}

/** Visitors see every base plan; members see their exam's plans (extra major once they have BSEd Full). */
function visible(p: Plan, profile: Profile | null, hasBase: boolean) {
  if (!profile?.exam_id) return !p.is_addon;
  if (p.exam_id && p.exam_id !== profile.exam_id) return false;
  return !p.is_addon || hasBase;
}

function includes(p: Plan, profile: Profile | null, majorName: Map<string, string>) {
  if (p.is_addon) return "Adds one more major to your BSEd plan";
  const major = p.majors_included > 0 ? (profile?.major_id ? majorName.get(profile.major_id) : "your major") : null;
  return `General Education + Professional Education${major ? ` + ${major}` : ""}`;
}

/** "GCash or PalawanPay" for the wallets whose QR code is up, or null. Members only (RLS), so visitors get null. */
async function activeQrWallets(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("payment_qr_codes").select("wallet").eq("is_active", true).order("wallet");
  const names = ((data ?? []) as { wallet: Wallet }[]).map((w) => WALLET_NAMES[w.wallet]);
  return names.length ? names.join(" or ") : null;
}

function PaymentNotes({ online, qrWallets }: { online: boolean; qrWallets: string | null }) {
  return (
    <section aria-label="How to pay" className="flex flex-col gap-2 text-sm text-muted">
      {online && <p>🔒 Online payments are processed securely by PayMongo (GCash, Maya, card or QR Ph). We never see your card or wallet details. Access unlocks within a minute.</p>}
      {qrWallets && (
        <p>
          {online ? "Or pay" : "Pay"} by scanning our {qrWallets} QR code and sending us the reference number. {APP.manualReviewTime} Your access
          unlocks once we confirm the payment.
        </p>
      )}
    </section>
  );
}
