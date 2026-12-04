import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

// Pages that need a signed-in user. (Paid-content checks happen in the database via RLS.)
// Other /study pages stay open so visitors can try the free sample.
const PROTECTED = ["/home", "/onboarding", "/settings", "/stats", "/study/weak", "/admin"];
// Pages a signed-in user doesn't need.
const AUTH_PAGES = ["/login", "/signup"];

const matches = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

export async function proxy(request: NextRequest) {
  const { response, userId } = await updateSession(request);
  const path = request.nextUrl.pathname;

  const redirect = (to: string) => {
    const r = NextResponse.redirect(new URL(to, request.url));
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  };

  if (!userId && matches(path, PROTECTED)) {
    // Keep only the path in ?next= (no personal data in URLs).
    return redirect(`/login?next=${encodeURIComponent(path)}`);
  }
  if (userId && matches(path, AUTH_PAGES)) {
    return redirect("/home");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|txt|xml)$).*)"],
};
