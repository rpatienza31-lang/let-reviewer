import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";
import { deviceLabel } from "@/lib/payments/format";
import { DEVICE_CHECK_COOKIE, DEVICE_CHECK_SECONDS, DEVICE_COOKIE, DEVICE_COOKIE_OPTIONS } from "@/lib/devices/cookies";

// Pages that need a signed-in user. (Paid-content checks happen in the database via RLS.)
// Other /study pages stay open so visitors can try the free sample.
const PROTECTED = ["/home", "/onboarding", "/settings", "/stats", "/study/weak", "/admin", "/devices", "/receipts", "/unlock/success", "/unlock/pay"];
// Pages a signed-in user doesn't need.
const AUTH_PAGES = ["/login", "/signup"];
// Never device-checked (the limit page itself, sign-out, webhooks and APIs).
const NO_DEVICE_CHECK = ["/devices", "/auth", "/api"];

const matches = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

export async function proxy(request: NextRequest) {
  const session = await updateSession(request);
  const { supabase, userId } = session;
  const path = request.nextUrl.pathname;

  // Cookies set along the way (refreshed session, device id) are copied onto whatever we return.
  const extra: Parameters<NextResponse["cookies"]["set"]>[] = [];
  const finish = (r: NextResponse) => {
    session.response().cookies.getAll().forEach((c) => r.cookies.set(c));
    extra.forEach((args) => r.cookies.set(...args));
    return r;
  };
  const redirect = (to: string) => finish(NextResponse.redirect(new URL(to, request.url)));

  if (!userId && matches(path, PROTECTED)) {
    // Keep only the path in ?next= (no personal data in URLs).
    return redirect(`/login?next=${encodeURIComponent(path)}`);
  }
  if (userId && matches(path, AUTH_PAGES)) {
    return redirect("/home");
  }

  // Device limit. Every browser gets a random device id on its first visit (before signing in), so
  // parallel requests after sign-in all carry the same id. Signed-in page loads register it, at most
  // every 10 minutes per browser.
  const key = request.cookies.get(DEVICE_COOKIE)?.value;
  if (!key || key.length < 16) {
    extra.push([DEVICE_COOKIE, crypto.randomUUID(), { ...DEVICE_COOKIE_OPTIONS, maxAge: 60 * 60 * 24 * 365 }]);
  }
  const isPage =
    request.method === "GET" && !request.headers.has("next-action") && !request.headers.has("next-router-prefetch") && !matches(path, NO_DEVICE_CHECK);
  if (key && key.length >= 16 && userId && isPage && request.cookies.get(DEVICE_CHECK_COOKIE)?.value !== userId) {
    const { data, error } = await supabase.rpc("register_device", { p_device_key: key, p_label: deviceLabel(request.headers.get("user-agent")) });
    if (!error && data === "limit") return redirect("/devices");
    if (!error && data === "revoked") {
      await supabase.rpc("forget_device", { p_device_key: key });
      await supabase.auth.signOut();
      return redirect("/login?signedout=device");
    }
    // On a database error, let the visit through and try again next time.
    if (!error) extra.push([DEVICE_CHECK_COOKIE, userId, { ...DEVICE_COOKIE_OPTIONS, maxAge: DEVICE_CHECK_SECONDS }]);
  }
  return finish(session.response());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|ocr/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|txt|xml)$).*)"],
};
