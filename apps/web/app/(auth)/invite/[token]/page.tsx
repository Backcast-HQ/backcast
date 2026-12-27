import { Alert, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "../../actions.ts";
import { getSystemDb } from "../../../../lib/db.ts";
import { roleHelp, ROLE_COPY } from "../../../../lib/members.ts";
import { signInProviders } from "../../../../lib/auth.ts";
import { currentUser } from "../../../../lib/session.ts";
import { SocialButtons } from "../../social-buttons.tsx";
import { AcceptForm } from "./accept-form.tsx";
import { acceptInvite } from "./actions.ts";

// The token is in the address: never send it on to another site as a referrer.
export const metadata: Metadata = { title: "Invitation", referrer: "no-referrer" };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const LINK = "font-semibold text-action underline underline-offset-2";

const CLOSED: Record<"expired" | "accepted" | "revoked", string> = {
  expired: "This invitation has expired. Ask whoever invited you for a new one.",
  accepted: "This invitation has already been used.",
  revoked: "This invitation was withdrawn. Ask whoever invited you for a new one.",
};

/**
 * Where an invitation link leads. Signed out: create an account (or sign in) and come back here.
 * Signed in as the invited address: one button to join. Anyone else is told whose it is.
 */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const view = TOKEN.test(token) ? await getSystemDb().invitationByToken(token) : null;
  const user = await currentUser();
  const here = `/invite/${token}`;

  if (!view) {
    return (
      <Card className="flex flex-col gap-3 p-5 sm:p-6">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Invitation not found</h1>
        <p className="text-sm text-text-2">
          Check the link, or ask whoever invited you for a new one.
        </p>
      </Card>
    );
  }

  const heading = (
    <div className="flex flex-col gap-1.5">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
        Join {view.workspaceName}
      </h1>
      <p className="text-sm text-text-2">
        You&apos;re invited as {ROLE_COPY[view.role].label.toLowerCase()}, for {view.email}.{" "}
        {roleHelp(view.role, view.allBrands)}
      </p>
    </div>
  );

  if (view.state !== "open") {
    return (
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        {heading}
        <Alert tone="warning">{CLOSED[view.state]}</Alert>
      </Card>
    );
  }

  if (!user) {
    const next = encodeURIComponent(here);
    return (
      <>
        <Card className="flex flex-col gap-4 p-5 sm:p-6">
          {heading}
          <SocialButtons providers={signInProviders()} next={here} />
          <Link
            href={`/sign-up?next=${next}&email=${encodeURIComponent(view.email)}`}
            className="inline-flex h-10 items-center justify-center rounded-md bg-action px-4 text-sm font-semibold text-action-text hover:bg-action-hover"
          >
            Create your account with a password
          </Link>
        </Card>
        <p className="text-center text-sm text-muted">
          Already use Backcast as {view.email}?{" "}
          <Link href={`/sign-in?next=${next}`} className={LINK}>
            Sign in
          </Link>
        </p>
      </>
    );
  }

  if (user.email.toLowerCase() !== view.email) {
    return (
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        {heading}
        <Alert tone="warning">
          You&apos;re signed in as {user.email}. Sign out, then open this link again and sign in or
          create an account as {view.email}.
        </Alert>
        <form action={signOut}>
          <button type="submit" className={LINK}>
            Sign out
          </button>
        </form>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      {heading}
      <AcceptForm action={acceptInvite.bind(null, token)} workspace={view.workspaceName} />
    </Card>
  );
}
