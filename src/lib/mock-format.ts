// Pure helpers for mock-exam scores and times (safe on server and client; unit-tested).

export const PASSING_PCT = 75;

/** Whole-number percent. Rounds down so 74.9% never shows as a passing "75%". */
export const pct = (score: number, total: number) => (total > 0 ? Math.floor((score / total) * 100 + 1e-9) : 0);

export const isPassing = (score: number, total: number) => total > 0 && score / total >= PASSING_PCT / 100;

/** "1:05:09" / "12:04" */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

const dateFmt = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" });
export const shortDate = (iso: string) => dateFmt.format(new Date(iso));
