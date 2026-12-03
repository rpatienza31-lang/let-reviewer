import Link from "next/link";
import { Card } from "@/components/ui";
import { GoogleButton, SignInForm } from "../auth-forms";

export const metadata = { title: "Sign in" };

// Fully static: ?next= and ?error= are read in the browser so the form is never re-rendered
// (and cleared) while someone is typing on a slow connection.
export default function LoginPage() {
  return (
    <Card className="flex flex-col gap-5">
      <h1 className="text-2xl font-bold">Welcome back!</h1>
      <GoogleButton />
      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
      <SignInForm />
      <p className="text-center text-sm">
        New here? <Link href="/signup" className="font-semibold text-brand underline">Create an account</Link>
      </p>
    </Card>
  );
}
