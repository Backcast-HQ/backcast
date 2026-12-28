import { Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { signOut } from "../../actions.ts";
import { requireUser } from "../../../../lib/session.ts";

export const metadata: Metadata = { title: "Organization sign-in", robots: { index: false } };

/**
 * Said to a member of a workspace that asks for an identity provider it hasn't got (ADR 0064). It
 * names no workspace: anyone signed in can open it.
 */
export default async function SsoNeededPage() {
  const user = await requireUser("/");
  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
        This workspace needs your organization&rsquo;s sign-in
      </h1>
      <p className="text-sm text-text-2">
        It isn&rsquo;t set up right now, so {user.email} can&rsquo;t open the workspace. One of its
        owners can still sign in with a password and fix it.
      </p>
      <form action={signOut}>
        <Button type="submit" variant="secondary" className="w-full">
          Sign out
        </Button>
      </form>
    </Card>
  );
}
