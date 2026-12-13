import type { ReactNode } from "react";
import type { NavItem } from "../lib/nav.ts";
import { requireUser } from "../lib/session.ts";
import { versionLink } from "../lib/version.ts";
import { sharedUrl } from "../lib/workspace-hosts.ts";
import { AccountMenu } from "./account-menu.tsx";
import { walkthroughDone } from "../app/(app)/actions.ts";
import type { WalkthroughStep } from "../lib/walkthrough.ts";
import { AppShell } from "./app-shell.tsx";
import { WalkthroughProvider } from "./walkthrough.tsx";

/**
 * The app shell with the signed-in account at the foot of the menu. Inside a workspace, it carries
 * the first-login walkthrough too (`walkthrough`): it opens by itself on a first visit, and the
 * menu's "How Backcast works" opens it again.
 */
export async function SignedInShell({
  nav,
  context,
  sections,
  walkthrough,
  children,
}: {
  nav: readonly NavItem[];
  context?: ReactNode;
  sections?: ReactNode;
  walkthrough?: { steps: readonly WalkthroughStep[]; firstVisit: boolean };
  children: ReactNode;
}) {
  const user = await requireUser();
  const version = versionLink(process.env.BACKCAST_VERSION);
  const shell = (
    <AppShell
      nav={nav}
      context={context}
      sections={sections}
      account={<AccountMenu user={user} />}
      footer={
        <a
          href={version.href}
          target="_blank"
          rel="noreferrer"
          className="label-mono px-2.5 py-1 normal-case hover:text-text hover:underline"
        >
          {version.label}
        </a>
      }
      home={sharedUrl("/")}
    >
      {children}
    </AppShell>
  );
  if (!walkthrough) return shell;
  return (
    <WalkthroughProvider
      userId={user.id}
      steps={walkthrough.steps}
      firstVisit={walkthrough.firstVisit}
      onSeen={walkthroughDone}
    >
      {shell}
    </WalkthroughProvider>
  );
}
