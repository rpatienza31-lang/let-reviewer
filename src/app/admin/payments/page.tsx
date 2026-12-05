import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { methodName, peso } from "@/lib/payments/format";
import { WALLETS, WALLET_NAMES } from "@/lib/payments/manual";
import { QrForm, ReviewForms } from "./forms";

export const metadata = { title: "Payments to check" };

type Row = {
  id: string;
  user_id: string;
  plan_id: string;
  majors: string[];
  amount_centavos: number;
  method: string | null;
  reference_no: string | null;
  payer_name: string | null;
  promo_code: string | null;
  status: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  reject_reason: string | null;
  plans: { name: string } | null;
};
const COLS = "id, user_id, plan_id, majors, amount_centavos, method, reference_no, payer_name, promo_code, status, submitted_at, reviewed_at, reject_reason, plans(name)";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export default function AdminPaymentsPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-5 py-8">
      <Link href="/settings" className="min-h-11 self-start py-2 font-semibold text-brand">← Settings</Link>
      <h1 className="text-2xl font-bold">GCash / PalawanPay payments</h1>
      <Suspense fallback={<Skeleton lines={6} />}>
        <AdminOnly />
      </Suspense>
    </main>
  );
}

/** Admins only (the database checks again on every read and action). */
async function AdminOnly() {
  const profile = await requireProfile();
  if (profile.role !== "admin") notFound();
  return (
    <>
      <Queue />
      <QrCodes />
    </>
  );
}

async function emailsFor(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("id, email").in("id", ids);
  return new Map(((data ?? []) as { id: string; email: string | null }[]).map((p) => [p.id, p.email ?? "—"]));
}

/** Which waiting payments have a receipt screenshot, and the reference the buyer's browser read from it. */
async function proofsFor(ids: string[]) {
  if (!ids.length) return new Map<string, string | null>();
  const supabase = await createClient();
  const { data } = await supabase.from("payment_proofs").select("payment_id, ocr_reference").in("payment_id", ids);
  return new Map(((data ?? []) as { payment_id: string; ocr_reference: string | null }[]).map((p) => [p.payment_id, p.ocr_reference]));
}

async function Queue() {
  const supabase = await createClient();
  const [{ data: waitingData }, { data: doneData }] = await Promise.all([
    supabase.from("payments").select(COLS).eq("provider", "manual").eq("status", "pending").not("submitted_at", "is", null).order("submitted_at"),
    supabase.from("payments").select(COLS).eq("provider", "manual").not("reviewed_at", "is", null).order("reviewed_at", { ascending: false }).limit(20),
  ]);
  const waiting = (waitingData ?? []) as unknown as Row[];
  const done = (doneData ?? []) as unknown as Row[];
  const [emails, proofs] = await Promise.all([emailsFor([...new Set([...waiting, ...done].map((r) => r.user_id))]), proofsFor(waiting.map((r) => r.id))]);

  return (
    <>
      <section aria-labelledby="waiting-h" className="flex flex-col gap-3">
        <h2 id="waiting-h" className="text-lg font-semibold">Waiting for you ({waiting.length})</h2>
        <p className="text-sm text-muted">
          For each one, open your GCash or PalawanPay app → transaction history, and find the reference number. Approve only if it’s there with the
          same amount. Screenshots can be faked, so always check the app.
        </p>
        {waiting.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface px-4 py-3">Nothing to check right now. 🎉</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {waiting.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-2xl font-bold">{peso(r.amount_centavos)}</p>
                  <p className="font-semibold">{methodName(r.method)}</p>
                </div>
                <p>
                  Ref. No. <span className="select-all font-mono text-lg font-bold tracking-wider">{r.reference_no}</span>
                </p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted">Paid by</dt><dd>{r.payer_name ?? "—"}</dd>
                  <dt className="text-muted">Buyer</dt><dd className="break-all">{emails.get(r.user_id)}</dd>
                  <dt className="text-muted">Plan</dt><dd>{r.plans?.name ?? r.plan_id}{r.majors.length ? ` (${r.majors.join(", ")})` : ""}{r.promo_code ? ` · promo ${r.promo_code}` : ""}</dd>
                  <dt className="text-muted">Sent</dt><dd>{when(r.submitted_at)}</dd>
                </dl>
                <Proof paymentId={r.id} has={proofs.has(r.id)} read={proofs.get(r.id) ?? null} typed={r.reference_no} />
                <ReviewForms paymentId={r.id} reference={r.reference_no ?? ""} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section aria-labelledby="done-h" className="flex flex-col gap-2">
          <h2 id="done-h" className="text-lg font-semibold">Recently checked</h2>
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface text-sm">
            {done.map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 px-4 py-3">
                <p>
                  <span className={r.status === "paid" ? "font-semibold text-right" : r.status === "failed" ? "font-semibold text-wrong" : "font-semibold"}>
                    {r.status === "paid" ? "Approved" : r.status === "failed" ? "Rejected" : r.status}
                  </span>{" "}
                  · {peso(r.amount_centavos)} {methodName(r.method)} · <span className="font-mono">{r.reference_no}</span>
                </p>
                <p className="break-all text-muted">{emails.get(r.user_id)} · {when(r.reviewed_at)}{r.reject_reason ? ` · ${r.reject_reason}` : ""}</p>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">To undo an approval (e.g. a refund), use the refund steps in the README for now.</p>
        </section>
      )}
    </>
  );
}

async function QrCodes() {
  const supabase = await createClient();
  const { data } = await supabase.from("payment_qr_codes").select("wallet, account_name, is_active, updated_at");
  const byWallet = new Map(((data ?? []) as { wallet: string; account_name: string; is_active: boolean; updated_at: string }[]).map((q) => [q.wallet, q]));
  return (
    <section aria-labelledby="qr-h" className="flex flex-col gap-3">
      <h2 id="qr-h" className="text-lg font-semibold">Your QR codes</h2>
      <p className="text-sm text-muted">
        In GCash or PalawanPay, open your “Receive money” / “My QR” screen, save or screenshot the QR code, and upload it here. Buyers see only the QR
        codes that are switched on.
      </p>
      {WALLETS.map((w) => {
        const q = byWallet.get(w);
        return (
          <div key={w} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 sm:flex-row">
            {q ? (
              // eslint-disable-next-line @next/next/no-img-element -- private, per-user image route
              <img src={`/api/qr/${w}?v=${Date.parse(q.updated_at)}`} alt={`Current ${WALLET_NAMES[w]} QR code`} width={160} height={160} className="h-40 w-40 shrink-0 rounded-xl bg-white object-contain p-2" />
            ) : (
              <div className="flex h-40 w-40 shrink-0 items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted">No QR yet</div>
            )}
            <div className="flex flex-1 flex-col gap-2">
              <h3 className="font-semibold">{WALLET_NAMES[w]} {q && !q.is_active ? <span className="text-sm font-normal text-muted">(hidden)</span> : null}</h3>
              <QrForm wallet={w} name={WALLET_NAMES[w]} accountName={q?.account_name ?? ""} active={q?.is_active ?? true} hasImage={Boolean(q)} />
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** The buyer's receipt screenshot, if they attached one. A help only: the wallet's history is the proof. */
function Proof({ paymentId, has, read, typed }: { paymentId: string; has: boolean; read: string | null; typed: string | null }) {
  if (!has) return <p className="text-sm text-muted">No screenshot attached.</p>;
  return (
    <div className="flex items-start gap-3">
      <a href={`/api/proof/${paymentId}`} target="_blank" rel="noopener noreferrer" className="shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element -- a private image from our own API */}
        <img src={`/api/proof/${paymentId}`} alt="Buyer's receipt screenshot" loading="lazy" className="max-h-48 w-auto rounded-lg border border-border" />
      </a>
      <div className="flex flex-col gap-1 text-sm">
        <a href={`/api/proof/${paymentId}`} target="_blank" rel="noopener noreferrer" className="underline">Open full size</a>
        {read ? (
          read === typed ? (
            <p>✓ The screenshot shows the same reference number.</p>
          ) : (
            <p className="font-semibold">⚠ The screenshot seems to show <span className="font-mono">{read}</span>, not what the buyer typed. Look closely.</p>
          )
        ) : (
          <p className="text-muted">The reference number couldn’t be read from the screenshot.</p>
        )}
        <p className="text-muted">Screenshots can be edited. Approve only if the payment is in your wallet history.</p>
      </div>
    </div>
  );
}
