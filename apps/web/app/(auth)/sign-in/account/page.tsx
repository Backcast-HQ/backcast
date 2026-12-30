import type { HeldView } from "@backcast/auth";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { canSendEmail } from "../../../../lib/email.ts";
import { heldView } from "../../../../lib/held-sign-in.ts";
import { refuseElsewhere } from "../../../../lib/sign-in-request.ts";
import { WAY_NAMES } from "../../../../lib/way-names.ts";
import { MailForm, OwnerForm, PasswordForm, StartAgain } from "./held-forms.tsx";

export const metadata: Metadata = { title: "Your account", robots: { index: false } };

const H1 = "font-display text-2xl font-bold tracking-[-0.02em]";

function Or() {
  return (
    <p className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      or
    </p>
  );
}

/** Google or Microsoft has shown the address is theirs, or a mailed link has. */
function Proven({ view }: { view: Extract<HeldView, { proven: true }> }) {
  const name = WAY_NAMES[view.provider];
  const email = <strong className="break-all">{view.email}</strong>;
  const { account } = view;
  if (!account) {
    return (
      <>
        <h1 className={H1}>Finish signing up</h1>
        <p className="text-sm">
          There&apos;s no Backcast account for {email} yet. Go on to make one, and sign in to it
          with {name}.
        </p>
        <OwnerForm left={null} label="Create account" />
      </>
    );
  }
  if (!account.takeOver) {
    return (
      <>
        <h1 className={H1}>You already have an account</h1>
        <p className="text-sm">
          There&apos;s a Backcast account for {email}. Go on, and you can sign in to it with {name}{" "}
          from now on.
        </p>
        <OwnerForm left={null} label={`Continue with ${name}`} />
      </>
    );
  }
  return (
    <>
      <h1 className={H1}>You already have an account</h1>
      {account.hasPassword ? (
        <>
          <p className="text-sm">
            There&apos;s a Backcast account for {email}, made with a password. Enter it once, and
            you can use either one from now on: {name} or the password.
          </p>
          <PasswordForm email={view.email} />
          <Or />
          {/* Works without JavaScript, and keeps what this ends out of the way until it's wanted. */}
          {/* It can be opened before the page's scripts have loaded, and React would call that a mismatch. */}
          <details suppressHydrationWarning className="group flex flex-col">
            <summary className="cursor-pointer list-none self-center text-center text-sm font-semibold text-action underline underline-offset-2 [&::-webkit-details-marker]:hidden">
              I don&apos;t remember it, or didn&apos;t choose it
            </summary>
            <div className="mt-4 flex flex-col gap-3">
              <p className="text-sm">
                You&apos;ve shown that the email address is yours, so the account is too.
              </p>
              <OwnerForm left={account.takeOver} label={`Continue with ${name}`} />
            </div>
          </details>
        </>
      ) : (
        <>
          <p className="text-sm">There&apos;s a Backcast account for {email}.</p>
          <OwnerForm left={account.takeOver} label={`Continue with ${name}`} />
        </>
      )}
    </>
  );
}

/**
 * Someone came back from Google or Microsoft with an address that has an account they can't simply be
 * let into (ADR 0065). It says nothing about whether there is one until the address is shown to be
 * theirs.
 */
export default async function HeldSignInPage() {
  await refuseElsewhere();
  const view = await heldView();
  if (!view) {
    return (
      <Card className="flex flex-col gap-5 p-5 sm:p-6">
        <h1 className={H1}>Signing in</h1>
        <StartAgain />
      </Card>
    );
  }
  const name = WAY_NAMES[view.provider];
  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      {view.proven ? (
        <Proven view={view} />
      ) : (
        <>
          <h1 className={H1}>Is this your email address?</h1>
          <p className="text-sm">
            {name} says yours is <strong className="break-all">{view.email}</strong>, but
            hasn&apos;t checked. If you have a Backcast account for it, enter its password once, and
            you can sign in with {name} from now on.
          </p>
          <PasswordForm email={view.email} />
          {canSendEmail() ? (
            <>
              <Or />
              <p className="text-sm">No password, or forgotten it? Show us it&apos;s yours.</p>
              <MailForm email={view.email} />
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}
