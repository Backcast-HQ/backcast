import type { SignInWay } from "@backcast/auth";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "../../../components/app-shell.tsx";
import { SaidOnArrival } from "../../../components/said-on-arrival.tsx";
import { SignedInShell } from "../../../components/signed-in-shell.tsx";
import { WaysToSignIn, type WayRow } from "../../../components/ways-to-sign-in.tsx";
import { waysToSignIn } from "../../../lib/auth.ts";
import { signInUrl } from "../../../lib/auth-messages.ts";
import type { NavItem } from "../../../lib/nav.ts";
import { requireUser, signInHeaders } from "../../../lib/session.ts";
import { WAY_NAMES } from "../../../lib/way-names.ts";
import { sharedUrl } from "../../../lib/workspace-hosts.ts";
import { signInAgain } from "./actions.ts";

export const metadata: Metadata = { title: "Your account" };

const NAV: readonly NavItem[] = [{ href: "/", label: "Workspaces", icon: "overview" }];
const WAYS: readonly SignInWay[] = ["password", "google", "microsoft"];

/** What a trip to Google or Microsoft from here came to, for a toast. */
function arrival(query: Record<string, string | string[] | undefined>, email: string) {
  const named = (value: unknown) =>
    value === "google" || value === "microsoft" ? WAY_NAMES[value] : null;
  const added = named(query.added);
  if (added) return { message: `You can sign in with ${added} from now on.` };
  if (typeof query.error !== "string") return null;
  const name = named(query.way) ?? "That";
  const said: Record<string, string> = {
    access_denied: `${name} wasn't added: you canceled.`,
    email_does_not_match: `${name} wasn't added: that account has another email address. Use the one for ${email}.`,
    account_already_linked_to_different_user: `${name} wasn't added: that account already signs in to another Backcast account.`,
  };
  const message = Object.hasOwn(said, query.error) ? said[query.error] : undefined;
  return { message: message ?? `${name} wasn't added. Try again.`, error: true };
}

/** The signed-in person's own account: the ways they sign in, and changing them (ADR 0065). */
export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser("/account");
  const view =
    user.own && !user.onlyWorkspace ? await waysToSignIn().list(await signInHeaders()) : null;
  if (user.own && !user.onlyWorkspace && !view) redirect(sharedUrl(signInUrl("/account")));
  const said = view ? arrival(await searchParams, user.email) : null;
  return (
    <SignedInShell nav={NAV}>
      {said ? <SaidOnArrival {...said} /> : null}
      <PageHeader title="Your account" />
      {view ? (
        <Card className="flex max-w-2xl flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">Ways to sign in</h2>
            <p className="text-sm text-text-2">
              Use any that&apos;s on to sign in as{" "}
              <strong className="break-all">{user.email}</strong>. Two are safer than one: if you
              lose the first, you can still get in.
            </p>
          </div>
          {view.recent ? null : (
            <Alert tone="info">
              <div className="flex flex-col items-start gap-2.5">
                <p>
                  To change these, sign in again first. That way nobody else can, on a computer you
                  left open.
                </p>
                <form action={signInAgain}>
                  <Button type="submit" variant="secondary" size="sm">
                    Sign in again
                  </Button>
                </form>
              </div>
            </Alert>
          )}
          <WaysToSignIn rows={rowsOf(view)} email={user.email} change={view.recent} />
        </Card>
      ) : (
        <Elsewhere own={user.own} email={user.email} />
      )}
    </SignedInShell>
  );
}

function rowsOf(view: NonNullable<Awaited<ReturnType<ReturnType<typeof waysToSignIn>["list"]>>>) {
  const works = (way: SignInWay) => view.on.includes(way) && view.offered.includes(way);
  const vouched = (way: SignInWay) => way === "password" || !view.unvouched.includes(way);
  return WAYS.filter((way) => view.on.includes(way) || view.offered.includes(way)).map(
    (way): WayRow => ({
      way,
      on: view.on.includes(way),
      offered: view.offered.includes(way),
      unvouched: way !== "password" && view.unvouched.includes(way),
      // The password takes any nobody vouched for with it, so one of those isn't enough to be left.
      removable: WAYS.some(
        (other) => other !== way && works(other) && (way !== "password" || vouched(other)),
      ),
      alone: !WAYS.some((other) => other !== way && works(other)),
      takes: way === "password" ? view.unvouched.filter((other) => view.on.includes(other)) : [],
    }),
  );
}

/** Not theirs to change with this sign-in, and where it is. */
function Elsewhere({ own, email }: { own: boolean; email: string }): ReactNode {
  return (
    <Card className="flex max-w-2xl flex-col items-start gap-3 text-sm text-text-2">
      {own ? (
        <>
          <h2 className="text-base font-semibold text-text">
            You came in through your organization
          </h2>
          <p>
            You signed in to this workspace through your organization&apos;s own sign-in, so your
            organization looks after your password. Ask whoever runs it to change anything.
          </p>
          <p>
            Want another way in, for other workspaces?{" "}
            <Link
              href={sharedUrl("/forgot-password")}
              className="font-semibold text-action underline underline-offset-2"
            >
              Set a password for {email}
            </Link>
            .
          </p>
        </>
      ) : (
        <>
          <h2 className="text-base font-semibold text-text">Only {email} can see this</h2>
          <p>You&apos;re looking at Backcast as them. How they sign in is theirs to change.</p>
        </>
      )}
    </Card>
  );
}
