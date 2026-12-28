import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../components/app-shell.tsx";
import { WorkspaceForm } from "../../../../components/create-forms.tsx";
import { SignedInShell } from "../../../../components/signed-in-shell.tsx";
import type { NavItem } from "../../../../lib/nav.ts";
import { requireUser } from "../../../../lib/session.ts";
import { workspaceDomain } from "../../../../lib/workspace-hosts.ts";
import { createWorkspaceAction } from "../../create-actions.ts";

export const metadata: Metadata = { title: "Create a workspace" };

const NAV: readonly NavItem[] = [{ href: "/?all", label: "Workspaces", icon: "overview" }];

/** "Create a workspace". Anyone signed in may; they become its owner. */
export default async function NewWorkspacePage() {
  // A sign-in held to one workspace (ADR 0063) makes no others.
  if ((await requireUser("/workspaces/new")).onlyWorkspace) notFound();
  return (
    <SignedInShell nav={NAV}>
      <PageHeader eyebrow="Workspaces" title="Create a workspace" />
      <Card className="flex max-w-xl flex-col gap-5 p-5 sm:p-6">
        <p className="text-sm text-muted">
          A workspace holds an agency&apos;s brands and the people who work on them. You&apos;ll be
          its owner.
        </p>
        <WorkspaceForm action={createWorkspaceAction} domain={workspaceDomain()?.domain} />
      </Card>
    </SignedInShell>
  );
}
