import Link from "next/link";
import { ButtonLink } from "@/components/ui";
import { SiteFooter } from "@/components/site-footer";
import { APP } from "@/config/app";

const features = [
  { title: "Know why you got it wrong", body: "Every item explains why your answer is wrong, why the right one is right, and a tip so you don’t repeat the mistake." },
  { title: "Review hands-free", body: "Audio mode reads lessons and questions aloud — pause to think, then hear the answer. Perfect for the commute or chores." },
  { title: "Built for your exam", body: "BEEd (Gen Ed + Prof Ed) or BSEd (Gen Ed + Prof Ed + your major). Works offline once downloaded." },
];

export default function Landing() {
  return (
    <>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-8 px-5 py-10">
        <header className="flex flex-col gap-4">
          <p className="w-fit rounded-full bg-sun px-3 py-1 text-sm font-semibold text-[#121a33]">LET · March 2027</p>
          <h1 className="text-3xl font-bold leading-tight">{APP.name}</h1>
          <p className="text-lg text-muted">{APP.tagline}</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/study/profed/practice">Try 20 free questions</ButtonLink>
            <ButtonLink href="/signup" variant="secondary">Create free account</ButtonLink>
          </div>
          <p className="text-sm">
            Already have an account? <Link href="/login" className="font-semibold text-brand underline">Sign in</Link>
          </p>
        </header>
        <ul className="flex flex-col gap-4">
          {features.map((f) => (
            <li key={f.title} className="rounded-2xl border border-border bg-surface p-5">
              <h2 className="font-semibold">{f.title}</h2>
              <p className="text-muted">{f.body}</p>
            </li>
          ))}
        </ul>
      </main>
      <SiteFooter />
    </>
  );
}
