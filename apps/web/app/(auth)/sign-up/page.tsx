import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../../lib/session.ts";
import { AuthForm } from "../auth-form.tsx";

export const metadata: Metadata = { title: "Create account" };

export default async function SignUpPage() {
  if (await currentUser()) redirect("/");
  return (
    <>
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Create account</h1>
          <p className="text-sm text-muted">
            The first account sets up this Backcast. Everyone after joins by invitation.
          </p>
        </div>
        <AuthForm mode="sign-up" />
      </Card>
      <p className="text-center text-sm text-muted">
        Have an account?{" "}
        <Link href="/sign-in" className="font-semibold text-action underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </>
  );
}
