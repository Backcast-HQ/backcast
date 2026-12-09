import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { safeNext } from "../../../lib/auth-messages.ts";
import { currentUser } from "../../../lib/session.ts";
import { AuthForm } from "../auth-form.tsx";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next } = await searchParams;
  const target = safeNext(next);
  if (await currentUser()) redirect(target);
  return (
    <>
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Sign in</h1>
        <AuthForm mode="sign-in" {...(target === "/" ? {} : { next: target })} />
      </Card>
      <p className="text-center text-sm text-muted">
        Setting up Backcast?{" "}
        <Link href="/sign-up" className="font-semibold text-action underline underline-offset-2">
          Create the first account
        </Link>
      </p>
    </>
  );
}
