import type { ReactNode } from "react";
import type { NavItem } from "../lib/nav.ts";
import { requireUser } from "../lib/session.ts";
import { sharedUrl } from "../lib/workspace-hosts.ts";
import { AccountMenu } from "./account-menu.tsx";
import { AppShell } from "./app-shell.tsx";

/** The app shell with the signed-in account at the foot of the menu. */
export async function SignedInShell({
  nav,
  context,
  sections,
  children,
}: {
  nav: readonly NavItem[];
  context?: ReactNode;
  sections?: ReactNode;
  children: ReactNode;
}) {
  const user = await requireUser();
  return (
    <AppShell
      nav={nav}
      context={context}
      sections={sections}
      account={<AccountMenu user={user} />}
      home={sharedUrl("/")}
    >
      {children}
    </AppShell>
  );
}
