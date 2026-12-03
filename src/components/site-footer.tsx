import Link from "next/link";
import { APP } from "@/config/app";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border px-5 py-6 text-sm text-muted">
      <div className="mx-auto flex max-w-xl flex-col gap-3">
        <p>{APP.disclaimer}</p>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link className="underline" href="/privacy">Privacy Notice</Link>
          <Link className="underline" href="/terms">Terms of Use</Link>
          <Link className="underline" href="/refunds">Refund Policy</Link>
        </nav>
        <p>© 2026 {APP.owner}</p>
      </div>
    </footer>
  );
}
