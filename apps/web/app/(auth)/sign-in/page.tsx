import { Alert, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInProviders } from "../../../lib/auth.ts";
import { safeNext, socialErrorMessage } from "../../../lib/auth-messages.ts";
import { afterSignIn } from "../../../lib/handoff.ts";
import { currentUser } from "../../../lib/session.ts";
import { heldNext } from "../../../lib/held-next.ts";
import { ssoOn } from "../../../lib/sso-on.ts";
import { AuthForm } from "../auth-form.tsx";
import { EmailFirst } from "../email-first.tsx";
import { SocialButtons } from "../social-buttons.tsx";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next, error, confirmed, password, reset } = await searchParams;
  const target = safeNext(next);
  const user = await currentUser();
  if (user) {
    // Signed in by a provider to one workspace (ADR 0064): only a page of that one needs no more.
    const to = user.onlyWorkspace ? await heldNext(user, target) : await afterSignIn(target);
    if (to) redirect(to);
  }
  const refused = socialErrorMessage(error);
  // Sent here to use the account itself, not its organization's sign-in (/auth/sso/refused).
  const emailFirst = ssoOn() && password !== "1";
  // From an emailed confirmation link that worked (BACKCAST_EMAIL_VERIFICATION).
  const justConfirmed = !refused && confirmed === "1";
  const back = target === "/" ? {} : { next: target };
  return (
    <>
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Sign in</h1>
        {refused ? (
          <Alert tone="danger" role="alert" id="social-error">
            {refused}
          </Alert>
        ) : null}
        {!refused && reset === "1" ? (
          <p role="status" id="new-password" className="text-sm">
            Your new password is set. Sign in with it to continue.
          </p>
        ) : null}
        {justConfirmed ? (
          <p role="status" id="confirmed" className="text-sm">
            Your email address is confirmed. Sign in with your password to continue.
          </p>
        ) : null}
        <SocialButtons
          providers={signInProviders()}
          {...(emailFirst ? { or: "your email" } : {})}
          {...back}
        />
        {emailFirst ? <EmailFirst {...back} /> : <AuthForm mode="sign-in" {...back} />}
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
