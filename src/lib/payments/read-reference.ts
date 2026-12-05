// Finds the wallet reference number in text read (OCR) from a GCash / PalawanPay receipt screenshot.
// Pure and small, so it is unit-tested; the buyer always checks the result before sending.
import { isValidReference, normalizeReference } from "./manual";

// "Ref No.", "Ref. No:", "Reference Number", "Reference #", "Ref ID", "Transaction No." …
const LABEL = /\b(?:ref(?:erence)?|transaction|txn)\b\.?\s*(?:no\b\.?|num(?:ber)?\b\.?|id\b|#)?\s*[:.#-]?\s*/i;

// OCR often mixes up these letters and digits inside a number.
const DIGIT_FIXES: Record<string, string> = { O: "0", o: "0", D: "0", Q: "0", I: "1", l: "1", "|": "1", i: "1", Z: "2", S: "5", s: "5", B: "8" };

/** Fix look-alike letters in a group that is mostly digits ("12O4" → "1204"). */
function fixDigits(group: string): string {
  const digits = (group.match(/\d/g) ?? []).length;
  if (digits / group.length < 0.6) return group;
  return group.replace(/[OoDQIl|iZSsB]/g, (c) => DIGIT_FIXES[c]);
}

/** Read a reference from the text after a label: groups of letters/digits until a word without digits (a month, "PM"). */
function fromRemainder(rest: string): string | null {
  const groups = rest.trim().split(/\s+/);
  const taken: string[] = [];
  for (const raw of groups) {
    const g = fixDigits(raw.replace(/[^A-Za-z0-9|]/g, ""));
    if (!g || /[^A-Za-z0-9]/.test(g) || /[:/]/.test(raw)) break; // "4:12", "12/05" end it
    if (!/\d/.test(g)) break; // "Jun", "PM", "Amount"
    taken.push(g);
    if (normalizeReference(taken.join("")).length >= 30) break;
  }
  const ref = normalizeReference(taken.join(""));
  return isValidReference(ref) ? ref : null;
}

export function readReference(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const m = LABEL.exec(lines[i]);
    if (!m) continue;
    const found = fromRemainder(lines[i].slice(m.index + m[0].length)) ?? (i + 1 < lines.length ? fromRemainder(lines[i + 1]) : null);
    if (found) return found;
  }
  // No label read: a GCash-style 13-digit reference ("1234 567 890123").
  const gcash = text.match(/(?<![\d])(\d{4})\s?(\d{3})\s?(\d{6})(?![\d])/);
  return gcash ? gcash.slice(1).join("") : null;
}
