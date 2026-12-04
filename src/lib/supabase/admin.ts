import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "./env";

/**
 * Service-role client: bypasses RLS. Use ONLY in trusted server code that has no user session and
 * has verified its caller another way (the PayMongo webhook after its signature check).
 */
export function createAdminClient() {
  const { url } = supabaseEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY (server-only). See .env.example.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
