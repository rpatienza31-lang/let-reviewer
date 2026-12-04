"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth";
import { siteUrl } from "@/lib/site-url";
import { registerThisDevice } from "@/lib/devices/register";

// `email` is echoed back so the field keeps its value after React resets the form.
export type AuthState = { error?: string; info?: string; email?: string } | undefined;

const friendly = (message: string) => {
  if (/invalid login credentials/i.test(message)) return "Wrong email or password. Pakicheck ulit.";
  if (/email not confirmed/i.test(message)) return "Please confirm your email first — check your inbox for our link.";
  if (/already registered/i.test(message)) return "That email already has an account. Try signing in instead.";
  if (/password/i.test(message) && /least/i.test(message)) return "Use a password with at least 8 characters.";
  return message;
};

export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: friendly(error.message), email };
  if ((await registerThisDevice(supabase, data.user.id)) === "limit") redirect("/devices");
  redirect(safeNext(String(form.get("next") ?? "")));
}

export async function signUp(_: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const consent = form.get("consent") === "on";
  if (!email || !password) return { error: "Enter your email and a password.", email };
  if (password.length < 8) return { error: "Use a password with at least 8 characters.", email };
  if (!consent) return { error: "Please agree to the Privacy Notice to create an account.", email };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Read by the database sign-up trigger to record consent (RA 10173).
      data: { privacy_consent: "true" },
      emailRedirectTo: `${await siteUrl()}/auth/callback?next=/onboarding`,
    },
  });
  if (error) return { error: friendly(error.message), email };
  if (data.session) {
    await registerThisDevice(supabase, data.session.user.id);
    redirect("/onboarding");
  } // email confirmation disabled in Supabase
  return { info: "Almost there! We sent a confirmation link to your email. Open it on this device to continue." };
}

export async function signInWithGoogle(form: FormData) {
  const supabase = await createClient();
  const next = safeNext(String(form.get("next") ?? ""));
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${await siteUrl()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error || !data.url) redirect("/login?error=google");
  redirect(data.url);
}
