"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button, FormMessage } from "@/components/ui";
import { saveExamChoice, type OnboardingState } from "./actions";

type Option = { id: string; name: string };

export function OnboardingForm(props: {
  exams: Option[];
  majors: Option[];
  needsConsent: boolean;
  initialExam: string | null;
  initialMajor: string | null;
}) {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(saveExamChoice, undefined);
  const [exam, setExam] = useState(props.initialExam ?? "");

  return (
    <form action={action} className="flex flex-col gap-6">
      {props.needsConsent && (
        <label className="flex min-h-11 items-start gap-3 rounded-xl border border-border bg-surface p-4 text-sm">
          <input type="checkbox" name="consent" required className="mt-1 size-5 shrink-0 accent-brand" />
          <span>
            I agree to the <Link href="/privacy" className="font-medium text-brand underline">Privacy Notice</Link> and consent
            to the processing of my personal data under the Data Privacy Act of 2012.
          </span>
        </label>
      )}

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">Which LET are you taking?</legend>
        {props.exams.map((e) => (
          <label
            key={e.id}
            className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 border-border bg-surface px-4 py-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft"
          >
            <input
              type="radio"
              name="exam"
              value={e.id}
              checked={exam === e.id}
              onChange={() => setExam(e.id)}
              className="size-5 accent-brand"
              required
            />
            <span>
              <span className="block font-semibold">{e.name}</span>
              <span className="block text-sm text-muted">
                {e.id === "beed" ? "General Education + Professional Education" : "Gen Ed + Prof Ed + your major"}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {exam === "bsed" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="major" className="text-lg font-semibold">Your major</label>
          <select
            id="major"
            name="major"
            required
            defaultValue={props.initialMajor ?? ""}
            className="min-h-11 rounded-xl border border-border bg-surface px-4 py-2.5 text-base text-text"
          >
            <option value="" disabled>Choose your major…</option>
            {props.majors.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
          <p className="text-sm text-muted">You can change this later in Settings.</p>
        </div>
      )}

      <FormMessage message={state?.error} />
      <Button type="submit" disabled={pending || !exam}>{pending ? "Saving…" : "Continue"}</Button>
    </form>
  );
}
