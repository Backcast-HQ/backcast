import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "../../components/app-shell.tsx";
import { EmptyState } from "../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../components/list.tsx";
import { SignedInShell } from "../../components/signed-in-shell.tsx";
import { demoAvailable } from "../../lib/demo.ts";
import type { NavItem } from "../../lib/nav.ts";
import { requireUser } from "../../lib/session.ts";
import { myWorkspaces } from "../../lib/workspace.ts";
import { openDemo } from "./actions.ts";
import { workspaceUrl } from "../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Workspaces" };

const NAV: readonly NavItem[] = [{ href: "/", label: "Workspaces", icon: "overview" }];
const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;

/** The workspaces the signed-in person belongs to. With exactly one, it opens that one. */
export default async function WorkspacesPage({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const workspaces = await myWorkspaces(user.id);
  const { all } = await searchParams;
  const [only] = workspaces;
  if (only && workspaces.length === 1 && all === undefined) redirect(workspaceUrl(only.slug));
  const demo = workspaces.length === 0 && (await demoAvailable());

  return (
    <SignedInShell nav={NAV}>
      <PageHeader
        title="Workspaces"
        actions={
          workspaces.length > 0 ? (
            <Button asChild variant="secondary" size="sm">
              <Link href="/workspaces/new">Create a workspace</Link>
            </Button>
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
              {demo ? (
                <form action={openDemo}>
                  <Button type="submit" variant="secondary" size="sm">
                    Open the demo workspace
                  </Button>
                </form>
              ) : null}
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
