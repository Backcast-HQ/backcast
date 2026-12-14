import { listBrands, listMembers } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { DeleteWorkspace } from "../../../../../../components/delete-workspace.tsx";
import { canDeleteWorkspace, signedInRecently } from "../../../../../../lib/workspace-deletion.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Workspace" };

/**
 * The workspace itself, for owners: its name and address, and the Danger zone that deletes it
 * (ADR 0039). Admins and members get a 404, as for a page that isn't there.
 */
export default async function WorkspaceSettingsPage({
  params,
}: PageProps<"/w/[slug]/settings/workspace">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { role, brands, members } = await inWorkspace(ctx, async (tx, role) => ({
    role,
    brands: canDeleteWorkspace(role) ? (await listBrands(tx)).length : 0,
    members: canDeleteWorkspace(role) ? (await listMembers(tx)).length : 0,
  }));
  if (!canDeleteWorkspace(role)) notFound();
  const fresh = await signedInRecently();

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Workspace" />
      <div className="flex max-w-xl flex-col gap-4">
        <Card className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">About this workspace</h2>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Name</dt>
            <dd className="min-w-0 break-words">{ctx.workspace.name}</dd>
            <dt className="text-muted">Address</dt>
            <dd className="min-w-0 break-all font-mono text-[13px]">{ctx.workspace.slug}</dd>
          </dl>
        </Card>
        <section
          aria-labelledby="danger-zone"
          className="flex flex-col gap-3 rounded-lg border border-danger p-4"
        >
          <h2 id="danger-zone" className="text-base font-semibold text-danger">
            Danger zone
          </h2>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Delete this workspace</h3>
            <p className="text-sm text-text-2">
              Deletes every brand, connection, report and target in it, all its synced data and
              stored credentials, and the accounts of people who belong to no other workspace.
              It&apos;s locked at once and deleted after 7 days; until then any owner can cancel.
            </p>
          </div>
          <div>
            <DeleteWorkspace
              slug={ctx.workspace.slug}
              name={ctx.workspace.name}
              brands={brands}
              members={members}
              fresh={fresh}
            />
          </div>
        </section>
      </div>
    </>
  );
}
