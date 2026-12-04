import Link from "next/link";
import { Card } from "@/components/ui";
import { GoogleOption, SignInForm } from "../auth-forms";

export const metadata = { title: "Sign in" };

// Fully static: ?next= and ?error= are read in the browser so the form is never re-rendered
// (and cleared) while someone is typing on a slow connection.
export default function LoginPage() {
  return (
    <Card className="flex flex-col gap-5">
      <h1 className="text-2xl font-bold">Welcome back!</h1>
      <GoogleOption />
      <SignInForm />
      <p className="text-center text-sm">
        New here? <Link href="/signup" className="font-semibold text-brand underline">Create an account</Link>
      </p>
    </Card>
  );
}
