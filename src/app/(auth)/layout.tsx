import Link from "next/link";
import { APP } from "@/config/app";
import { SiteFooter } from "@/components/site-footer";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
        <Link href="/" className="text-lg font-bold text-brand">{APP.name}</Link>
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
