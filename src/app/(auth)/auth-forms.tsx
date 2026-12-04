"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button, Field, FormMessage } from "@/components/ui";
import { useSearchParam } from "@/lib/use-search-param";
import { signIn, signInWithGoogle, signUp, type AuthState } from "./actions";

/** Where to go after sign-in: an explicit prop, else ?next= from the URL. Validated again on the server. */
function useNext(explicit?: string) {
  const fromUrl = useSearchParam("next");
  return explicit ?? fromUrl ?? "";
}

/** Google sign-in is shown only once it's set up in Supabase (Auth → Providers → Google). */
export const GOOGLE_ENABLED = process.env.NEXT_PUBLIC_ENABLE_GOOGLE_SIGNIN === "true";

/** "Continue with Google" + an "or" divider, or nothing while Google sign-in is off. */
export function GoogleOption({ next }: { next?: string }) {
  if (!GOOGLE_ENABLED) return null;
  return (
    <>
      <GoogleButton next={next} />
      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

export function GoogleButton({ next: explicit }: { next?: string }) {
  const next = useNext(explicit);
  return (
    <form action={signInWithGoogle}>
      <input type="hidden" name="next" value={next} />
      <Button type="submit" variant="secondary" className="w-full">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        Continue with Google
      </Button>
    </form>
  );
}

export function SignInForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(signIn, undefined);
  const next = useNext();
  const redirectError = useSearchParam("error");
  const signedOut = useSearchParam("signedout");
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      {redirectError && !state && <FormMessage message="Sign-in didn't go through. Please try again." />}
      {signedOut === "device" && !state && <FormMessage tone="info" message="You were signed out here from another device. Sign in again to keep studying." />}
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.email} key={state?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <FormMessage message={state?.error} />
      <Button type="submit" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}

export function SignUpForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(signUp, undefined);
  if (state?.info) return <FormMessage tone="info" message={state.info} />;
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.email} key={state?.email} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required hint="At least 8 characters." />
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <input type="checkbox" name="consent" required className="mt-1 size-5 shrink-0 accent-brand" />
        <span>
          I agree to the <Link href="/privacy" className="font-medium text-brand underline">Privacy Notice</Link> and{" "}
          <Link href="/terms" className="font-medium text-brand underline">Terms of Use</Link>, and consent to the
          processing of my personal data under the Data Privacy Act of 2012.
        </span>
      </label>
      <FormMessage message={state?.error} />
      <Button type="submit" disabled={pending}>{pending ? "Creating account…" : "Create account"}</Button>
    </form>
  );
}
