"use client";
import { useActionState } from "react";
import { WALLET_NAMES, type Wallet } from "@/lib/payments/manual";
import { submitQrPayment, type SubmitState } from "../actions";

/** Reference number form for a manual GCash / PalawanPay payment. */
export function PayForm({ paymentId, wallets }: { paymentId: string; wallets: Wallet[] }) {
  const [state, submit, sending] = useActionState<SubmitState, FormData>(submitQrPayment, null);
  return (
    <form action={submit} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5">
      <input type="hidden" name="payment" value={paymentId} />
      {wallets.length > 1 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">I paid with</legend>
          <div className="flex gap-3">
            {wallets.map((w) => (
              <label key={w} className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-xl border border-border px-4 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                <input type="radio" name="wallet" value={w} required /> {WALLET_NAMES[w]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <input type="hidden" name="wallet" value={wallets[0]} />
      )}
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Reference number</span>
        <input
          name="reference"
          required
          minLength={6}
          maxLength={60}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="e.g. 1234 567 890123"
          className="min-h-11 rounded-xl border border-border bg-surface px-4 py-2.5 text-base tracking-wide"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Name on the account you paid from <span className="font-normal text-muted">(optional)</span></span>
        <input name="payer" maxLength={80} autoComplete="name" className="min-h-11 rounded-xl border border-border bg-surface px-4 py-2.5 text-base" />
        <span className="text-sm text-muted">Helps us find your payment faster.</span>
      </label>
      <button type="submit" disabled={sending} className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink disabled:opacity-70">
        {sending ? "Sending…" : "I’ve paid: send for checking"}
      </button>
      {state?.error && <p role="alert" className="text-sm text-wrong">{state.error}</p>}
    </form>
  );
}
