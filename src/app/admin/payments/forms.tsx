"use client";
import { useActionState, useState } from "react";
import { approvePayment, rejectPayment, saveQrCode, type AdminState } from "./actions";

function Message({ state }: { state: AdminState }) {
  if (!state) return null;
  return state.error ? <p role="alert" className="text-sm text-wrong">{state.error}</p> : <p role="status" className="text-sm text-right">{state.ok}</p>;
}

/** Approve / Reject one waiting payment. */
export function ReviewForms({ paymentId, reference }: { paymentId: string; reference: string }) {
  const [approved, approve, approving] = useActionState<AdminState, FormData>(approvePayment, null);
  const [rejected, reject, rejecting] = useActionState<AdminState, FormData>(rejectPayment, null);
  const [showReject, setShowReject] = useState(false);
  const busy = approving || rejecting;
  return (
    <div className="flex flex-col gap-2">
      <form
        action={approve}
        onSubmit={(e) => {
          if (!confirm(`Approve? Only if you found reference ${reference} with the right amount in your wallet history.`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="payment" value={paymentId} />
        <button disabled={busy} className="min-h-11 w-full rounded-xl bg-right px-4 font-semibold text-white disabled:opacity-60">
          {approving ? "Approving…" : "✓ Approve: I found this payment"}
        </button>
      </form>
      {showReject ? (
        <form action={reject} className="flex flex-col gap-2">
          <input type="hidden" name="payment" value={paymentId} />
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Reason (the buyer sees this)</span>
            <input
              name="reason"
              required
              maxLength={300}
              defaultValue="We couldn’t find a payment with this reference number and amount."
              className="min-h-11 rounded-xl border border-border bg-surface px-3"
            />
          </label>
          <button disabled={busy} className="min-h-11 rounded-xl border border-wrong px-4 font-semibold text-wrong disabled:opacity-60">
            {rejecting ? "Rejecting…" : "Reject payment"}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setShowReject(true)} className="min-h-11 self-start text-sm font-semibold text-wrong underline">
          Not found? Reject…
        </button>
      )}
      <Message state={approved ?? rejected} />
    </div>
  );
}

/** Upload / replace a wallet's QR code. */
export function QrForm({ wallet, name, accountName, active, hasImage }: { wallet: string; name: string; accountName: string; active: boolean; hasImage: boolean }) {
  const [state, save, saving] = useActionState<AdminState, FormData>(saveQrCode, null);
  return (
    <form action={save} className="flex flex-col gap-3">
      <input type="hidden" name="wallet" value={wallet} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{hasImage ? "Replace QR image" : `${name} QR image`} (PNG/JPG, under 500 KB)</span>
        <input type="file" name="image" accept="image/png,image/jpeg,image/webp" required={!hasImage} className="text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Account name buyers will see in {name}</span>
        <input name="account_name" required maxLength={80} defaultValue={accountName} placeholder="e.g. EV* M." className="min-h-11 rounded-xl border border-border bg-surface px-3" />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={hasImage ? active : true} /> Show this QR code to buyers
      </label>
      <button disabled={saving} className="min-h-11 self-start rounded-xl bg-brand px-5 font-semibold text-brand-ink disabled:opacity-60">
        {saving ? "Saving…" : "Save"}
      </button>
      <Message state={state} />
    </form>
  );
}
