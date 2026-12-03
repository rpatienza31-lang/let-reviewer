import Link from "next/link";
import { Card } from "@/components/ui";
import { GoogleButton, SignUpForm } from "../auth-forms";

export const metadata = { title: "Create account" };

export default function SignUpPage() {
  return (
    <Card className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">Create your account</h1>
        <p className="text-muted">Free to start. Try sample items before you buy.</p>
      </div>
      <GoogleButton next="/onboarding" />
      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
      <SignUpForm />
      <p className="text-center text-sm">
        Already have an account? <Link href="/login" className="font-semibold text-brand underline">Sign in</Link>
      </p>
    </Card>
  );
}
