import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInProviders } from "../../../lib/auth.ts";
import { safeNext } from "../../../lib/auth-messages.ts";
import { currentUser } from "../../../lib/session.ts";
import { AuthForm } from "../auth-form.tsx";
import { SocialButtons } from "../social-buttons.tsx";

export const metadata: Metadata = { title: "Create account" };

export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  const { next, email } = await searchParams;
  const target = safeNext(next);
  if (await currentUser()) redirect(target);
  const invitedEmail = typeof email === "string" ? email : undefined;
  return (
    <>
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Create account</h1>
          <p className="text-sm text-muted">
            The first account sets up this Backcast. Everyone after joins by invitation.
          </p>
        </div>
        {/* Google and Microsoft make an account only for an invitation, never the first one. */}
        {target.startsWith("/invite/") ? (
          <SocialButtons providers={signInProviders()} next={target} />
        ) : null}
        <AuthForm
          mode="sign-up"
          {...(target === "/" ? {} : { next: target })}
          {...(invitedEmail ? { email: invitedEmail } : {})}
        />
      </Card>
      <p className="text-center text-sm text-muted">
        Have an account?{" "}
        <Link
          href={target === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(target)}`}
          className="font-semibold text-action underline underline-offset-2"
        >
          Sign in
        </Link>
      </p>
    </>
  );
}
