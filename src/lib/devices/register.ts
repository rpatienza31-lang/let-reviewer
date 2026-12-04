import "server-only";
import { cookies, headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deviceLabel } from "@/lib/payments/format";
import { DEVICE_CHECK_COOKIE, DEVICE_CHECK_SECONDS, DEVICE_COOKIE, DEVICE_COOKIE_OPTIONS } from "./cookies";

/**
 * Register this browser right after signing in (server actions only: the proxy checks later page loads).
 * Returns "limit" when the account is already on its maximum number of devices.
 */
export async function registerThisDevice(supabase: SupabaseClient, userId: string): Promise<"ok" | "limit"> {
  const jar = await cookies();
  let key = jar.get(DEVICE_COOKIE)?.value;
  if (!key || key.length < 16) {
    key = crypto.randomUUID();
    jar.set(DEVICE_COOKIE, key, { ...DEVICE_COOKIE_OPTIONS, maxAge: 60 * 60 * 24 * 365 });
  }
  const label = deviceLabel((await headers()).get("user-agent"));
  let { data, error } = await supabase.rpc("register_device", { p_device_key: key, p_label: label });
  if (!error && data === "revoked") {
    // This browser was signed out from another device earlier; signing in again starts fresh.
    await supabase.rpc("forget_device", { p_device_key: key });
    ({ data, error } = await supabase.rpc("register_device", { p_device_key: key, p_label: label }));
  }
  if (error) return "ok"; // never block sign-in on a database hiccup; the proxy checks again later
  if (data === "limit") return "limit";
  jar.set(DEVICE_CHECK_COOKIE, userId, { ...DEVICE_COOKIE_OPTIONS, maxAge: DEVICE_CHECK_SECONDS });
  return "ok";
}
