"use client";
import { useActionState, useState } from "react";
import { peso } from "@/lib/payments/format";
import { quotePromo, startCheckout, startQrPayment, type BuyState, type QuoteState } from "./actions";

type Props = {
  planId: string;
  price: number;
  /** Extra major: the majors the member can add. */
  majorChoices?: { id: string; name: string }[];
  /** PayMongo checkout is set up (instant). */
  online: boolean;
  /** Our GCash / PalawanPay QR codes are up (checked by hand), e.g. "GCash or PalawanPay". */
  qrWallets: string | null;
};

/** Promo code + Pay button for one plan. The price shown is re-checked on the server at checkout. */
export function BuyForm({ planId, price, majorChoices, online, qrWallets }: Props) {
  const [quote, applyPromo, quoting] = useActionState<QuoteState, FormData>(quotePromo, null);
  const [buy, pay, paying] = useActionState<BuyState, FormData>(startCheckout, null);
  const [qrBuy, payQr, payingQr] = useActionState<BuyState, FormData>(startQrPayment, null);
  const busy = paying || payingQr;
  const error = buy?.error ?? qrBuy?.error;
  const [promo, setPromo] = useState("");
  const [showPromo, setShowPromo] = useState(false);
  const applied = quote?.code && quote.code === promo.trim().toUpperCase() ? quote : null;
  const total = applied ? Math.max(applied.total!, applied.total! > 0 ? 100 : 0) : price;

  return (
    <form action={pay} className="flex flex-col gap-3">
      <input type="hidden" name="plan" value={planId} />
      <input type="hidden" name="promo" value={applied?.code ?? ""} />
      {majorChoices && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Major to add</span>
          <select name="major" required defaultValue="" className="min-h-11 rounded-xl border border-border bg-surface px-3">
            <option value="" disabled>Choose a major</option>
            {majorChoices.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
      )}

      {showPromo ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`promo-${planId}`} className="text-sm font-medium">Promo code</label>
          <div className="flex gap-2">
            <input
              id={`promo-${planId}`}
              name="promo_try"
              value={promo}
              onChange={(e) => setPromo(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={40}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 uppercase"
            />
            <button
              type="submit"
              formAction={applyPromo}
              formNoValidate
              disabled={!promo.trim() || quoting}
              className="min-h-11 shrink-0 rounded-xl border border-border bg-surface px-4 text-sm font-semibold disabled:opacity-50"
            >
              {quoting ? "Checking…" : "Apply"}
            </button>
          </div>
          <p role="status" className="min-h-5 text-sm">
            {applied ? (
              <span className="text-right">✓ {applied.code}: −{peso(applied.discount!)}</span>
            ) : quote?.error && promo ? (
              <span className="text-wrong">{quote.error}</span>
            ) : null}
          </p>
        </div>
      ) : (
        <button type="button" onClick={() => setShowPromo(true)} className="min-h-11 self-start text-sm font-semibold text-brand underline">
          Have a promo code?
        </button>
      )}

      {total === 0 || online ? (
        <button
          type="submit"
          disabled={busy}
          className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink disabled:opacity-70"
        >
          {paying ? "Opening secure payment…" : total === 0 ? "Unlock for free" : `Pay ${peso(total)}${qrWallets ? " online (instant)" : ""}`}
        </button>
      ) : null}
      {total > 0 && qrWallets ? (
        <button
          type="submit"
          formAction={payQr}
          disabled={busy}
          className={`flex min-h-12 items-center justify-center rounded-xl px-4 font-semibold disabled:opacity-70 ${
            online ? "border border-border bg-surface" : "bg-brand text-brand-ink"
          }`}
        >
          {payingQr ? "Opening…" : `Pay ${peso(total)} by ${qrWallets} QR`}
        </button>
      ) : null}
      {total > 0 && !online && !qrWallets ? <p className="rounded-xl bg-sun/20 px-4 py-3 text-sm">Payment opens soon.</p> : null}
      {error && <p role="alert" className="text-sm text-wrong">{error}</p>}
    </form>
  );
}
