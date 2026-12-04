import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Receives active study time from the app (also via navigator.sendBeacon when a page closes).
// The database caps each report at 5 minutes.
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { seconds?: unknown } | null;
  const seconds = Math.round(Number(body?.seconds));
  if (!Number.isFinite(seconds) || seconds <= 0) return new NextResponse(null, { status: 204 });
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return new NextResponse(null, { status: 204 }); // visitors: nothing to record
  await supabase.rpc("add_study_seconds", { p_seconds: seconds });
  return new NextResponse(null, { status: 204 });
}
