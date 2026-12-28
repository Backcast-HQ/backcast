import { Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { signOut } from "../../actions.ts";
import { customHosts } from "../../../../lib/custom-host.ts";
import { requireUser } from "../../../../lib/session.ts";

export const metadata: Metadata = { title: "Can't open that address", robots: { index: false } };

/**
 * Said to someone signed in who isn't in the workspace whose custom domain they opened (ADR 0063).
 * On the shared host, so the domain never hears who they are, and naming no workspace.
 */
export default async function HandoffRefusedPage() {
  if (!customHosts()) notFound();
  const user = await requireUser("/");
  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
        You can&rsquo;t open that address
      </h1>
      <p className="text-sm text-text-2">
        You&rsquo;re signed in as {user.email}, who isn&rsquo;t a member there. Ask whoever sent you
        the address to invite you, or sign out and open it again as someone else.
      </p>
      <form action={signOut}>
        <Button type="submit" variant="secondary" className="w-full">
          Sign out
        </Button>
      </form>
    </Card>
  );
}
