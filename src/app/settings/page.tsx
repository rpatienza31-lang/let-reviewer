import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { OfflineBadge } from "@/components/offline-badge";
import { requireOnboardedProfile } from "@/lib/auth";
import { areaIdsFor, getAreas, shortAreaName } from "@/lib/study";
import { DeviceSettings } from "./device-settings";
import { DeviceList } from "../devices/device-list";
import { createClient } from "@/lib/supabase/server";
import { PAYMENT_COLUMNS, type PaymentRow } from "@/lib/payments/receipt-data";
import { methodName, peso } from "@/lib/payments/format";

export const metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 pb-10 pt-4">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <Link href="/home" className="flex min-h-11 items-center gap-1 font-semibold text-brand"><span aria-hidden="true">←</span> Home</Link>
        <OfflineBadge />
      </header>
      <h1 className="text-2xl font-bold">Settings</h1>
      <Suspense fallback={<Skeleton lines={3} />}>
        <Account />
      </Suspense>
      <Suspense fallback={<Skeleton lines={1} />}>
        <Payments />
      </Suspense>
      <section aria-labelledby="devices-h" className="flex flex-col gap-1 rounded-2xl border border-border bg-surface p-5">
        <h2 id="devices-h" className="text-lg font-semibold">Signed-in devices</h2>
        <p className="text-sm text-muted">You can use your account on up to 2 devices.</p>
        <Suspense fallback={<Skeleton lines={1} />}>
          <DeviceList back="/settings" />
        </Suspense>
      </section>
      <DeviceSettings />
      <form action="/auth/signout" method="post">
        <button className="min-h-12 w-full rounded-xl border border-border bg-surface px-4 font-semibold">Sign out</button>
      </form>
    </main>
  );
}

async function Account() {
  const profile = await requireOnboardedProfile();
  const areas = await getAreas(areaIdsFor(profile));
  const major = areas.find((a) => a.kind === "major");
  return (
    <section aria-labelledby="exam-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
      <h2 id="exam-h" className="text-lg font-semibold">Exam</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Exam</dt>
        <dd className="font-medium">{profile.exam_id === "beed" ? "BEEd (Elementary)" : "BSEd (Secondary)"}</dd>
        {major && (
          <>
            <dt className="text-muted">Major</dt>
            <dd className="font-medium">{shortAreaName(major)}</dd>
          </>
        )}
        <dt className="text-muted">Email</dt>
        <dd className="break-all font-medium">{profile.email}</dd>
      </dl>
      <Link href="/onboarding" className="min-h-11 self-start py-2 text-sm font-semibold text-brand underline">Change exam or major</Link>
      {profile.role === "admin" && (
        <Link href="/admin/payments" className="flex min-h-11 items-center justify-center rounded-xl border border-brand px-4 font-semibold text-brand">
          Admin: GCash / PalawanPay payments to check
        </Link>
      )}
    </section>
  );
}

const STATUS: Record<PaymentRow["status"], string> = { paid: "Paid", pending: "Not completed", failed: "Failed", refunded: "Refunded" };

async function Payments() {
  const supabase = await createClient();
  const { data } = await supabase.from("payments").select(PAYMENT_COLUMNS).in("status", ["paid", "refunded"]).order("created_at", { ascending: false });
  const payments = (data ?? []) as unknown as PaymentRow[];
  return (
    <section id="payments" aria-labelledby="payments-h" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5">
      <h2 id="payments-h" className="text-lg font-semibold">Plan and receipts</h2>
      {payments.length === 0 ? (
        <p className="text-sm text-muted">You’re using the free sample.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{p.plans?.name ?? p.plan_id}</p>
                <p className="text-sm text-muted">
                  {peso(p.amount_centavos)} · {methodName(p.method ?? (p.provider === "promo" ? "promo" : null))} · {STATUS[p.status]}
                </p>
              </div>
              {p.receipt_no && <Link href={`/receipts/${p.id}`} className="min-h-11 shrink-0 py-2 text-sm font-semibold text-brand underline">Receipt</Link>}
            </li>
          ))}
        </ul>
      )}
      <Link href="/unlock" className="min-h-11 self-start py-2 text-sm font-semibold text-brand underline">See plans</Link>
    </section>
  );
}
