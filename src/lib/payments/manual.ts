// Manual GCash / PalawanPay QR payments: shared rules (pure, unit-tested). The database checks the same rules.

export const WALLETS = ["gcash", "palawanpay"] as const;
export type Wallet = (typeof WALLETS)[number];
export const WALLET_NAMES: Record<Wallet, string> = { gcash: "GCash", palawanpay: "PalawanPay" };
export const isWallet = (v: unknown): v is Wallet => typeof v === "string" && (WALLETS as readonly string[]).includes(v);

/** Letters and digits only, upper case — the same as public.normalize_reference(). */
export function normalizeReference(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}
export const isValidReference = (ref: string) => /^[A-Z0-9]{6,30}$/.test(ref);

/** QR code images an admin may upload. */
export const QR_MIME = ["image/png", "image/jpeg", "image/webp"] as const;
export const QR_MAX_BYTES = 500 * 1024;

/** Check the first bytes really are a PNG, JPEG or WebP image (don't trust the browser's type). */
export function sniffImage(bytes: Uint8Array): (typeof QR_MIME)[number] | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}
