import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { canSendEmail } from "../../../lib/email.ts";
import { isSsoStart } from "../../../lib/handoff.ts";
import { ForgotForm } from "./forgot-form.tsx";

export const metadata: Metadata = { title: "Forgot your password?", robots: { index: false } };

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  // Whether this install sends email is read as it runs, never as it's built.
  await connection();
  const email = canSendEmail();
  const { next } = await searchParams;
  return (
    <>
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
            Forgot your password?
          </h1>
          {email ? (
            <p className="text-sm text-muted">
              Enter the email address you sign in with, and we&apos;ll send a link to set a new one.
              It works for an account you made with Google or Microsoft, too.
            </p>
          ) : null}
        </div>
        {email ? (
          <ForgotForm {...(isSsoStart(next) ? { next } : {})} />
        ) : (
          <div className="flex flex-col gap-2 text-sm text-text-2" data-testid="no-email">
            <p>
              This Backcast isn&apos;t set up to send email, so it can&apos;t send you a link. Ask
              whoever runs it for one, and tell them the email address you sign in with.
            </p>
            <p>
              Do you run it? On the server,{" "}
              <code className="font-mono">backcast reset-password</code> with that address prints a
              link.
            </p>
          </div>
        )}
      </Card>
      <p className="text-center text-sm text-muted">
        <Link href="/sign-in" className="font-semibold text-action underline underline-offset-2">
          Back to signing in
        </Link>
      </p>
    </>
  );
}
