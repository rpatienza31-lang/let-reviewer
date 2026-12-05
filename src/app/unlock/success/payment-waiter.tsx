"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { APP } from "@/config/app";
import { getPaymentStatus, type PaymentStatus } from "../actions";

const POLL_MS = 2000;
const GIVE_UP_MS = 90_000;
const MANUAL_POLL_MS = 15_000;
const MANUAL_GIVE_UP_MS = 60 * 60_000;

/** Waits for PayMongo's webhook to confirm the payment (the redirect back can arrive first). */
export function PaymentWaiter({ paymentId }: { paymentId: string }) {
  const [state, setState] = useState<PaymentStatus | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const tick = async () => {
      const s = await getPaymentStatus(paymentId).catch(() => null);
      if (stop) return;
      if (s) setState(s);
      if (s && s.status !== "pending") return;
      // A GCash / PalawanPay QR payment waits for a person to check it: poll slowly, for up to an hour.
      const manual = s?.manual === true;
      if (Date.now() - started > (manual ? MANUAL_GIVE_UP_MS : GIVE_UP_MS)) { setSlow(true); return; }
      timer = setTimeout(tick, manual ? MANUAL_POLL_MS : POLL_MS);
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [paymentId]);

  if (state?.status === "paid") {
    return (
      <section role="status" className="flex flex-col gap-4 rounded-2xl border-2 border-right bg-right/5 p-6 text-center">
        <p className="text-4xl" aria-hidden="true">🎉</p>
        <h1 className="text-2xl font-bold">You’re all set!</h1>
        <p>Payment of {state.amount} {state.manual ? "confirmed" : "received"}. Full access is now unlocked. We emailed you a receipt.</p>
        <Link href="/home" className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink">Start studying</Link>
        <Link href={`/receipts/${paymentId}`} className="min-h-11 py-2 font-semibold text-brand underline">View receipt</Link>
      </section>
    );
  }
  if (state?.status === "missing") {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">We couldn’t find that payment</h1>
        <p>If you paid, your access will appear on the Plans page within a few minutes.</p>
        <Link href="/unlock" className="font-semibold text-brand underline">Go to Plans</Link>
      </section>
    );
  }
  if (state?.status === "failed" && state.manual) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">We couldn’t confirm your payment</h1>
        {state.rejectReason && <p className="rounded-xl border border-border bg-surface px-4 py-3">{state.rejectReason}</p>}
        <p>If you did pay, you don’t need to pay again: tap Try again, choose the same plan, skip step 1 and enter the reference number exactly as shown on your GCash or PalawanPay receipt.</p>
        <Link href="/unlock" className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink">Try again</Link>
      </section>
    );
  }
  if (state?.manual && state.status === "pending") {
    return (
      <section role="status" aria-live="polite" className="flex flex-col gap-3">
        <p className="text-4xl" aria-hidden="true">⏳</p>
        <h1 className="text-2xl font-bold">Payment sent for checking</h1>
        <p>Thank you! We’re checking your {state.amount} payment. {APP.manualReviewTime}</p>
        <p className="text-muted">
          {slow ? "You can close this page." : "This page updates by itself, or you can close it."} Your access unlocks automatically once
          we confirm, and the Plans page shows the status. Meanwhile you can keep studying the free sample.
        </p>
        <Link href="/home" className="flex min-h-12 items-center justify-center rounded-xl border border-border bg-surface px-4 font-semibold">Back to studying</Link>
      </section>
    );
  }
  if (state?.status === "failed" || state?.status === "refunded") {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">{state.status === "failed" ? "Payment didn’t go through" : "This payment was refunded"}</h1>
        <Link href="/unlock" className="font-semibold text-brand underline">Back to Plans</Link>
      </section>
    );
  }
  return (
    <section role="status" aria-live="polite" className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">Confirming your payment…</h1>
      {slow ? (
        <p>This is taking longer than usual. You can leave this page: your access unlocks automatically once PayMongo confirms the payment, and we’ll email your receipt. You can check the Plans page later to see your access.</p>
      ) : (
        <p className="text-muted">This usually takes a few seconds. Please keep this page open.</p>
      )}
      {!slow && <div className="h-2 w-full overflow-hidden rounded-full bg-border"><div className="h-full w-1/3 animate-pulse rounded-full bg-brand" /></div>}
    </section>
  );
}
