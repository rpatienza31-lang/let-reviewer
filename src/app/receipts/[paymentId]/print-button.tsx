"use client";
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="min-h-11 self-start rounded-xl border border-border px-4 font-semibold print:hidden">
      Print or save as PDF
    </button>
  );
}
