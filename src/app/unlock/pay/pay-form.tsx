"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { WALLET_NAMES, normalizeReference, type Wallet } from "@/lib/payments/manual";
import { readReferenceFromImage, shrinkImage } from "@/lib/payments/proof-image";
import { submitQrPayment, type SubmitState } from "../actions";

type Reading = "idle" | "shrinking" | "reading" | "found" | "notfound" | "failed";

/** Reference number form for a manual GCash / PalawanPay payment, with an optional receipt screenshot. */
export function PayForm({ paymentId, wallets }: { paymentId: string; wallets: Wallet[] }) {
  const [state, submit, sending] = useActionState<SubmitState, FormData>(submitQrPayment, null);
  const [reference, setReference] = useState("");
  const [proof, setProof] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading>("idle");
  const [readRef, setReadRef] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const typed = useRef(false);
  const pick = useRef(0);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function choose(file: File | undefined) {
    const run = ++pick.current;
    setPickError(null);
    setReadRef(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setPickError("Choose a picture (a screenshot of your receipt).");
      return;
    }
    setReading("shrinking");
    let small: Blob;
    try {
      small = await shrinkImage(file);
    } catch {
      if (run !== pick.current) return;
      setReading("failed");
      setPickError("We couldn’t open that picture. Try a screenshot (PNG or JPG).");
      return;
    }
    if (run !== pick.current) return;
    setProof(small);
    setPreview(URL.createObjectURL(small));
    setReading("reading");
    try {
      const found = await readReferenceFromImage(small);
      if (run !== pick.current) return;
      setReadRef(found);
      setReading(found ? "found" : "notfound");
      if (found && !typed.current) setReference(found);
    } catch {
      if (run !== pick.current) return;
      setReading("notfound");
    }
  }

  function removeProof() {
    pick.current++;
    setProof(null);
    setPreview(null);
    setReading("idle");
    setReadRef(null);
    setPickError(null);
  }

  const busy = reading === "shrinking";
  const mismatch = readRef && reference && normalizeReference(reference) !== readRef;

  return (
    <form
      action={(form) => {
        if (proof) form.set("proof", proof, "receipt.jpg");
        else form.delete("proof");
        return submit(form);
      }}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5"
    >
      <input type="hidden" name="payment" value={paymentId} />
      <input type="hidden" name="ocr" value={readRef ?? ""} />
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

      <div className="flex flex-col gap-1.5">
        <span className="font-medium" id="proof-label">Receipt screenshot <span className="font-normal text-muted">(optional)</span></span>
        {preview ? (
          <div className="flex items-start gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview */}
            <img src={preview} alt="Your receipt screenshot" className="max-h-40 w-auto rounded-lg border border-border" />
            <div className="flex flex-col gap-2 text-sm">
              <p aria-live="polite">
                {reading === "reading" && "Reading the reference number…"}
                {reading === "found" && <>We read <strong className="tracking-wide">{readRef}</strong>. Please check it below.</>}
                {reading === "notfound" && "We couldn’t read the reference number. Please type it below."}
              </p>
              <button type="button" onClick={removeProof} className="self-start underline">Remove picture</button>
            </div>
          </div>
        ) : (
          <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border px-4 text-center font-medium has-[:focus-visible]:outline-2">
            {busy ? "Opening picture…" : "📎 Attach your GCash / PalawanPay receipt"}
            <input
              type="file"
              accept="image/*"
              aria-labelledby="proof-label"
              className="sr-only"
              disabled={busy}
              onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }}
            />
          </label>
        )}
        <span className="text-sm text-muted">We read the reference number from it for you, and it helps us find your payment. Only you and our team can see it.</span>
        {pickError && <p role="alert" className="text-sm text-wrong">{pickError}</p>}
      </div>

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
          value={reference}
          onChange={(e) => { typed.current = e.target.value !== ""; setReference(e.target.value); }}
          className="min-h-11 rounded-xl border border-border bg-surface px-4 py-2.5 text-base tracking-wide"
        />
        {mismatch && (
          <span className="text-sm">
            Your screenshot says <strong className="tracking-wide">{readRef}</strong>.{" "}
            <button type="button" className="underline" onClick={() => { typed.current = false; setReference(readRef); }}>Use that</button>
          </span>
        )}
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Name on the account you paid from <span className="font-normal text-muted">(optional)</span></span>
        <input name="payer" maxLength={80} autoComplete="name" className="min-h-11 rounded-xl border border-border bg-surface px-4 py-2.5 text-base" />
        <span className="text-sm text-muted">Helps us find your payment faster.</span>
      </label>
      <button type="submit" disabled={sending || busy} className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink disabled:opacity-70">
        {sending ? "Sending…" : "I’ve paid: send for checking"}
      </button>
      {state?.error && <p role="alert" className="text-sm text-wrong">{state.error}</p>}
    </form>
  );
}
