import { getClient } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { LinkList, LinkListItem } from "../../../../../../../../components/list.tsx";
import { OAuthSignIn } from "../../../../../../../../components/oauth-sign-in.tsx";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { PROVIDERS, providerSetup } from "../../../../../../../../lib/connectors.ts";
import { oauthApp } from "../../../../../../../../lib/oauth.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Add a connection" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Add a connection: pick the platform, then paste its credentials. Owners and admins only; anyone
 * else gets a 404, as for a client they can't see.
 */
export default async function NewConnectionPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/c/[clientId]/connections/new">) {
  const { slug, clientId } = await params;
  if (!UUID.test(clientId)) notFound();
  const { provider, oauth } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  if (provider !== undefined && !setup) notFound();
  const ctx = await requireWorkspace(slug);
  const client = await inWorkspace(ctx, async (tx, role) =>
    canManageConnections(role) ? getClient(tx, clientId) : null,
  );
  if (!client) notFound();
  const base = `/w/${ctx.workspace.slug}/c/${client.id}/connections`;
  const app = setup ? oauthApp(setup.id) : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {client.name}: connections
          </Link>
        }
        title={setup ? `Connect ${setup.name}` : "Add a connection"}
      />
      {setup ? (
        <Card className="flex max-w-xl flex-col gap-4">
          {app ? (
            <OAuthSignIn
              provider={setup.id}
              family={app.family}
              slug={ctx.workspace.slug}
              clientId={client.id}
              outcome={typeof oauth === "string" ? oauth : undefined}
            />
          ) : null}
          <p className="text-sm text-text-2">{setup.pasteHelp}</p>
          <p className="text-xs text-muted">
            Backcast checks the credentials with {setup.name}, then stores them encrypted.
            They&apos;re never shown again.
          </p>
          <CredentialsForm
            slug={ctx.workspace.slug}
            clientId={client.id}
            provider={setup.id}
            fields={setup.fields.map(({ normalize: _server, ...field }) => field)}
          />
        </Card>
      ) : (
        <LinkList label="Platforms">
          {PROVIDERS.map((p) => (
            <LinkListItem
              key={p.id}
              href={`${base}/new?provider=${p.id}`}
              name={p.name}
              detail={oauthApp(p.id) ? "Sign in or paste credentials" : "Paste credentials"}
            />
          ))}
        </LinkList>
      )}
    </>
  );
}
