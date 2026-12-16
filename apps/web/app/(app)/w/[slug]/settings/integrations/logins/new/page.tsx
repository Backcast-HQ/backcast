import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../lib/connectors.ts";
import { pasteLoginProviders } from "../../../../../../../../lib/app-rows.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Add a login" };

/**
 * Adds a workspace login from Integrations, with no brand: an API key or token pasted once (a
 * Choozle API profile reaching every account it's added to), proven against the platform and
 * sealed, then mapped to brands on the login's page (ADR 0010; EJ, 2026-12-16). Owners and admins
 * only, as on a brand's Add a connection.
 */
export default async function NewLoginPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/settings/integrations/logins/new">) {
  const { slug } = await params;
  const { provider } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  if (!setup || !pasteLoginProviders().includes(setup.id)) notFound();
  const ctx = await requireWorkspace(slug);
  const allowed = await inWorkspace(ctx, async (_tx, role) => canManageConnections(role));
  if (!allowed) notFound();
  const back = workspacePath(ctx.workspace.slug, `/settings/integrations#${setup.id}`);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={back} className="text-action underline underline-offset-2">
            Integrations
          </Link>
        }
        title={`Add a ${setup.name} login`}
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <CredentialsForm
          slug={ctx.workspace.slug}
          provider={setup.id}
          fields={setup.fields.map(({ normalize: _server, ...field }) => field)}
          olderChoice={setup.olderChoice}
        >
          <p className="text-sm text-text-2">{setup.pasteHelp}</p>
          <p className="text-xs text-muted">
            Backcast checks the credentials with {setup.name}, then stores them encrypted as a login
            for the whole workspace. They&apos;re never shown again. Next, you choose which brand
            each account it reaches belongs to: nothing is connected until you do.
          </p>
        </CredentialsForm>
      </Card>
    </>
  );
}
