import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { PaymentWaiter } from "./payment-waiter";

export const metadata = { title: "Payment" };

export default function SuccessPage({ searchParams }: PageProps<"/unlock/success">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
      <Link href="/home" className="min-h-11 self-start py-2 font-semibold text-brand">← Home</Link>
      <Suspense fallback={<Skeleton lines={2} />}>
        <Waiter searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Waiter({ searchParams }: { searchParams: PageProps<"/unlock/success">["searchParams"] }) {
  const { payment } = await searchParams;
  const id = typeof payment === "string" ? payment : "";
  return <PaymentWaiter paymentId={id} />;
}
