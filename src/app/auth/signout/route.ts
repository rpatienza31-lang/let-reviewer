import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DEVICE_CHECK_COOKIE, DEVICE_COOKIE } from "@/lib/devices/cookies";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  // Free this device's slot (counts toward the 2-device limit).
  const key = request.cookies.get(DEVICE_COOKIE)?.value;
  if (key) await supabase.rpc("forget_device", { p_device_key: key });
  await supabase.auth.signOut();
  const r = NextResponse.redirect(new URL("/", request.url), { status: 303 });
  r.cookies.delete(DEVICE_CHECK_COOKIE);
  return r;
}
