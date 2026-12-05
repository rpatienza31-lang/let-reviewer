// Money and device labels for the UI. Pure, unit-tested.

/** ₱1,299.00 → "₱1,299"; centavos kept when not whole pesos ("₱539.10"). */
export function peso(centavos: number): string {
  const whole = centavos % 100 === 0;
  return `₱${(centavos / 100).toLocaleString("en-PH", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export const METHOD_NAMES: Record<string, string> = { gcash: "GCash", paymaya: "Maya", palawanpay: "PalawanPay", card: "Card", qrph: "QR Ph", promo: "Promo code" };
export const methodName = (m: string | null | undefined) => (m ? (METHOD_NAMES[m] ?? m) : "—");

/** "Chrome on Android", "Safari on iPhone"… from a User-Agent string (best effort, for the devices list). */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  const os = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows"
    : /Mac OS X|Macintosh/.test(s) ? "Mac" : /CrOS/.test(s) ? "Chromebook" : /Linux/.test(s) ? "Linux" : null;
  const browser = /SamsungBrowser/.test(s) ? "Samsung Internet" : /Edg\//.test(s) ? "Edge" : /OPR\/|Opera/.test(s) ? "Opera"
    : /Firefox\/|FxiOS/.test(s) ? "Firefox" : /CriOS|Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}

/** The last day of access. Entitlements end at midnight PH time, so show the day before ("April 30, 2027"). */
export function accessUntil(endsAt: string): string {
  return new Date(Date.parse(endsAt) - 1).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric" });
}
