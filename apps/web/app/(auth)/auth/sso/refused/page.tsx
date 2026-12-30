import { Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { signOut } from "../../../actions.ts";
import { isSsoStart } from "../../../../../lib/handoff.ts";
import { currentUser } from "../../../../../lib/session.ts";
import { ssoOn } from "../../../../../lib/sso-on.ts";

export const metadata: Metadata = {
  title: "Your organization's sign-in",
  robots: { index: false, follow: false },
};

const Text = ({ children }: { children: ReactNode }) => (
  <p className="text-sm break-words text-text-2">{children}</p>
);

/**
 * Said to someone their organization's sign-in vouched for, when that isn't enough to let them in (ADR
 * 0064). Only finishing a sign-in leads here, but anyone can open it, so it names no one and no
 * workspace.
 */
export default async function SsoRefusedPage({ searchParams }: PageProps<"/auth/sso/refused">) {
  if (!ssoOn()) notFound();
  const { why, next } = await searchParams;
  if (why === "invitation") {
    return (
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
          You need a new invitation
        </h1>
        <Text>
          You left this workspace or were removed from it, or your invitation to it ran out or was
          withdrawn, so your organization&rsquo;s sign-in can&rsquo;t add you. Ask an owner or admin
          of the workspace for an invitation.
        </Text>
      </Card>
    );
  }
  if (why !== "account") notFound();
  const user = await currentUser();
  const back = isSsoStart(next) ? { next } : undefined;
  const again = new URLSearchParams({ password: "1", ...back });
  const forgot = back ? `?${new URLSearchParams(back).toString()}` : "";
  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
        Sign in to your account once first
      </h1>
      <Text>
        An account already uses this email address. Sign in to that account once, and your
        organization&rsquo;s sign-in works from then on.
      </Text>
      {user ? (
        <form action={signOut} className="flex flex-col gap-4">
          <Text>You&rsquo;re signed in as {user.email}. Sign out first.</Text>
          <Button type="submit" variant="secondary" className="w-full">
            Sign out
          </Button>
        </form>
      ) : (
        <>
          <Button asChild className="w-full">
            <Link href={`/sign-in?${again.toString()}`}>Sign in to that account</Link>
          </Button>
          <Text>
            Forgot its password, or didn&rsquo;t make that account?{" "}
            <Link
              href={`/forgot-password${forgot}`}
              className="font-semibold text-action underline underline-offset-2"
            >
              Set a new password
            </Link>
            . The address is yours, so the account is too.
          </Text>
        </>
      )}
    </Card>
  );
}
