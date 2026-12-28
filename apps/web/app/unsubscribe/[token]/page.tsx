import { clipName } from "@backcast/core/email";
import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { UnsubscribeFrame } from "../../../components/unsubscribe-frame.tsx";
import { getSystemDb } from "../../../lib/db.ts";
import { currentCustomHost } from "../../../lib/workspace-session.ts";

export const metadata: Metadata = {
  title: "Email settings",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const Text = ({ children }: { children: ReactNode }) => (
  <p className="max-w-[65ch] text-sm text-text-2">{children}</p>
);

/**
 * The page behind the unsubscribe link in email a plugin sent outside a workspace (ADR 0059), for
 * anyone with the link and no account. Opening it changes nothing, since mail scanners open links:
 * only the button does, a plain form that works without scripts. It names the workspace, as the
 * email did, and never the address.
 */
export default async function UnsubscribePage({ params }: PageProps<"/unsubscribe/[token]">) {
  const { token } = await params;
  const found = await getSystemDb().unsubscribe.view(token);
  const at = await currentCustomHost();
  // A workspace's custom domain (ADR 0063) opens the links in its own email alone.
  if (!found || (at && found.workspaceId !== at.workspaceId)) notFound();
  const workspace = clipName(found.workspaceName) || "this workspace";
  if (found.unsubscribed) {
    return (
      <UnsubscribeFrame title="You're unsubscribed">
        <Text>
          You won&apos;t get this kind of email from {workspace} again. You can close this page.
        </Text>
      </UnsubscribeFrame>
    );
  }
  return (
    <UnsubscribeFrame title={`Stop these emails from ${workspace}?`}>
      <Text>
        {workspace} sent you this email with Backcast. Unsubscribe and you won&apos;t get this kind
        of email from them again.
      </Text>
      <form method="post" action={`/api/unsubscribe/${encodeURIComponent(token)}`}>
        <input type="hidden" name="from" value="page" />
        <Button type="submit">Unsubscribe</Button>
      </form>
    </UnsubscribeFrame>
  );
}
