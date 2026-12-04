import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { APP } from "@/config/app";
import { createClient } from "@/lib/supabase/server";
import { loadReceipt } from "@/lib/payments/receipt-data";
import { receiptLines } from "@/lib/payments/receipt";
import { PrintButton } from "./print-button";

export const metadata = { title: "Receipt" };

export default function ReceiptPage({ params }: PageProps<"/receipts/[paymentId]">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
      <Link href="/settings#payments" className="min-h-11 self-start py-2 font-semibold text-brand print:hidden">← Settings</Link>
      <Suspense fallback={<Skeleton lines={4} />}>
        <Receipt params={params} />
      </Suspense>
    </main>
  );
}

async function Receipt({ params }: { params: PageProps<"/receipts/[paymentId]">["params"] }) {
  const { paymentId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) notFound();
  const r = await loadReceipt(await createClient(), paymentId);
  if (!r) notFound();
  return (
    <article className="relative flex flex-col gap-4 rounded-2xl border border-border bg-surface p-6 print:border-0 print:p-0">
      <header>
        <p className="text-lg font-bold text-brand">{APP.name}</p>
        <h1 className="text-2xl font-bold">Payment receipt</h1>
      </header>
      {r.status === "refunded" && (
        <p className="self-start rounded-lg border-2 border-wrong px-3 py-1 font-bold uppercase tracking-wide text-wrong">Refunded</p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {receiptLines(r).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="whitespace-nowrap text-muted">{k}</dt>
            <dd className="text-end font-semibold">{v}</dd>
          </div>
        ))}
        <dt className="text-muted">Account</dt>
        <dd className="break-all text-end font-semibold">{r.email}</dd>
      </dl>
      <p className="text-sm text-muted">{APP.owner}<br />This is a payment acknowledgement, not an official receipt (BIR).</p>
      <PrintButton />
    </article>
  );
}
