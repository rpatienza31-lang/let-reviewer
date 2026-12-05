import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { APP } from "@/config/app";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { peso } from "@/lib/payments/format";
import { WALLET_NAMES, type Wallet } from "@/lib/payments/manual";
import { PayForm } from "./pay-form";

export const metadata = { title: "Pay with GCash or PalawanPay" };

export default function PayPage({ searchParams }: PageProps<"/unlock/pay">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
      <Link href="/unlock" className="min-h-11 self-start py-2 font-semibold text-brand">← Plans</Link>
      <Suspense fallback={<Skeleton lines={6} />}>
        <Pay searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

type Payment = {
  id: string;
  status: string;
  amount_centavos: number;
  provider_checkout_id: string | null;
  submitted_at: string | null;
  plans: { name: string } | null;
};

async function Pay({ searchParams }: { searchParams: PageProps<"/unlock/pay">["searchParams"] }) {
  await requireProfile();
  const { payment } = await searchParams;
  const id = typeof payment === "string" && /^[0-9a-f-]{36}$/i.test(payment) ? payment : null;
  if (!id) redirect("/unlock");
  const supabase = await createClient();
  const [{ data: p }, { data: qrs }] = await Promise.all([
    supabase.from("payments").select("id, status, amount_centavos, provider_checkout_id, submitted_at, plans(name)").eq("id", id).maybeSingle<Payment>(),
    supabase.from("payment_qr_codes").select("wallet, account_name, updated_at").eq("is_active", true).order("wallet"),
  ]);
  if (!p) redirect("/unlock");
  if (p.status !== "pending" || p.provider_checkout_id || p.submitted_at) redirect(`/unlock/success?payment=${p.id}`);
  const wallets = (qrs ?? []) as { wallet: Wallet; account_name: string; updated_at: string }[];

  if (wallets.length === 0) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">QR payment isn’t available right now</h1>
        <p>Please try again later, or choose another way to pay.</p>
        <Link href="/unlock" className="font-semibold text-brand underline">Back to Plans</Link>
      </section>
    );
  }
  const names = wallets.map((w) => WALLET_NAMES[w.wallet]).join(" or ");

  return (
    <>
      <h1 className="text-2xl font-bold">Pay with {names}</h1>
      <section aria-label="Amount" className="rounded-2xl border-2 border-brand bg-brand-soft p-5 text-center">
        <p className="text-sm text-muted">{p.plans?.name ?? "Plan"}</p>
        <p className="text-4xl font-bold">{peso(p.amount_centavos)}</p>
        <p className="text-sm">Pay this exact amount.</p>
      </section>

      <section aria-labelledby="step1" className="flex flex-col gap-3">
        <h2 id="step1" className="text-lg font-semibold">1. Pay to our QR code</h2>
        <ul className="flex flex-col gap-4">
          {wallets.map((w) => (
            <li key={w.wallet} className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface p-5">
              <p className="font-semibold">{WALLET_NAMES[w.wallet]}</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- private, per-user image route */}
              <img src={`/api/qr/${w.wallet}?v=${Date.parse(w.updated_at)}`} alt={`${WALLET_NAMES[w.wallet]} QR code for ${w.account_name}`} width={240} height={240} className="h-60 w-60 rounded-xl bg-white object-contain p-2" />
              <p className="text-sm">Account name: <span className="font-semibold">{w.account_name}</span></p>
              <a href={`/api/qr/${w.wallet}?download=1`} className="min-h-11 py-2 text-sm font-semibold text-brand underline">Save QR image</a>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          Paying from this phone? Save the QR image, open {names}, tap the QR scanner and upload the image from your gallery.
          Check that the account name matches before you pay.
        </p>
      </section>

      <section aria-labelledby="step2" className="flex flex-col gap-3">
        <h2 id="step2" className="text-lg font-semibold">2. Send us the reference number</h2>
        <p className="text-sm text-muted">You’ll find it on the receipt screen after paying (“Ref. No.”) and in your transaction history.</p>
        <PayForm paymentId={p.id} wallets={wallets.map((w) => w.wallet)} />
        <p className="text-sm text-muted">{APP.manualReviewTime} Your access unlocks as soon as we confirm it.</p>
      </section>
    </>
  );
}
