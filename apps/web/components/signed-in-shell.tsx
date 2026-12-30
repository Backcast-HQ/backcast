import type { ReactNode } from "react";
import type { PageFrame } from "../lib/frame.ts";
import type { NavItem } from "../lib/nav.ts";
import { requireUser } from "../lib/session.ts";
import { versionLink } from "../lib/version.ts";
import { sharedUrl } from "../lib/workspace-hosts.ts";
import { AccountMenu } from "./account-menu.tsx";
import { walkthroughDone } from "../app/(app)/actions.ts";
import type { WalkthroughStep } from "../lib/walkthrough.ts";
import { AppShell } from "./app-shell.tsx";
import { FrameMark, PoweredBy } from "./frame.tsx";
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
  feedback,
  frame,
  home,
  children,
}: {
  nav: readonly NavItem[];
  context?: ReactNode;
  sections?: ReactNode;
  walkthrough?: { steps: readonly WalkthroughStep[]; firstVisit: boolean };
  /** The menu's Send feedback, for whoever is offered it. */
  feedback?: ReactNode;
  /** A host's frame (ADR 0063), for a client: its mark, name and footer in place of Backcast's. */
  frame?: (PageFrame & { src: string }) | null;
  /** Where the logo goes; the workspace list without one. */
  home?: string;
  children: ReactNode;
}) {
  const user = await requireUser();
  const version = versionLink(process.env.BACKCAST_VERSION);
  const shell = (
    <AppShell
      nav={nav}
      context={context}
      sections={sections}
      account={<AccountMenu user={user} feedback={feedback} />}
      {...(frame && (frame.logo || frame.name)
        ? {
            mark: {
              node: <FrameMark frame={frame} src={frame.src} />,
              name: frame.name ?? "Workspace",
            },
          }
        : {})}
      footer={
        frame ? (
          <span className="flex flex-col gap-1.5 px-2.5 py-1 text-xs text-muted empty:hidden">
            {frame.footer ? <span className="break-words">{frame.footer}</span> : null}
            {frame.poweredBy ? <PoweredBy /> : null}
          </span>
        ) : (
          <a
            href={version.href}
            target="_blank"
            rel="noreferrer"
            className="label-mono px-2.5 py-1 normal-case hover:text-text hover:underline"
          >
            {version.label}
          </a>
        )
      }
      home={home ?? sharedUrl("/")}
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
