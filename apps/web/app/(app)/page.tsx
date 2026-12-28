import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "../../components/app-shell.tsx";
import { EmptyState } from "../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../components/list.tsx";
import { SignedInShell } from "../../components/signed-in-shell.tsx";
import { demoAvailable, offersDemo } from "../../lib/demo.ts";
import type { NavItem } from "../../lib/nav.ts";
import { requireUser } from "../../lib/session.ts";
import { myWorkspaces } from "../../lib/workspace.ts";
import { openDemo } from "./actions.ts";
import { workspaceUrl } from "../../lib/workspace-hosts.ts";
import { onlyWorkspaceUrl } from "../../lib/held-next.ts";

export const metadata: Metadata = { title: "Workspaces" };

const NAV: readonly NavItem[] = [{ href: "/", label: "Workspaces", icon: "overview" }];
const ROLE = { owner: "Owner", admin: "Admin", member: "Member", client: "Client" } as const;

/**
 * The workspaces the signed-in person belongs to. With exactly one, it opens that one (the
 * workspace card's `?all` shows the list anyway). With the demo loaded, anyone not in it yet is
 * offered it, here and from the card.
 */
export default async function WorkspacesPage({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const workspaces = await myWorkspaces(user.id);
  const { all } = await searchParams;
  const [only] = workspaces;
  // A sign-in held to one workspace (ADR 0063) has no list to show, or others to make.
  if (user.onlyWorkspace) {
    if (only) redirect(await onlyWorkspaceUrl(only));
    notFound();
  }
  if (only && workspaces.length === 1 && all === undefined) redirect(workspaceUrl(only.slug));
  const demo = offersDemo(workspaces, await demoAvailable());
  const openDemoButton = (
    <form action={openDemo}>
      <Button type="submit" variant="secondary" size="sm">
        Open the demo workspace
      </Button>
    </form>
  );

  return (
    <SignedInShell nav={NAV}>
      <PageHeader
        title="Workspaces"
        actions={
          workspaces.length > 0 ? (
            <>
              {demo ? openDemoButton : null}
              <Button asChild variant="secondary" size="sm">
                <Link href="/workspaces/new">Create a workspace</Link>
              </Button>
            </>
          ) : null
        }
      />
      {workspaces.length > 0 ? (
        <LinkList label="Workspaces">
          {workspaces.map((w) => (
            <LinkListItem
              key={w.id}
              href={workspaceUrl(w.slug)}
              name={w.name}
              detail={ROLE[w.role]}
            />
          ))}
        </LinkList>
      ) : (
        <EmptyState
          title="No workspaces yet"
          action={
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button asChild size="sm">
                <Link href="/workspaces/new">Create a workspace</Link>
              </Button>
              {demo ? openDemoButton : null}
            </div>
          }
        >
          {demo
            ? "Create one for your agency, or look around the demo: a year of data for an invented store."
            : "Create one for your agency, or ask someone who runs a workspace to add you to it."}
        </EmptyState>
      )}
    </SignedInShell>
  );
}
