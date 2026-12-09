import { getBrand } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { LinkList, LinkListItem } from "../../../../../../../../components/list.tsx";
import { OAuthSignIn } from "../../../../../../../../components/oauth-sign-in.tsx";
import { PlatformLogo } from "../../../../../../../../components/platform-logo.tsx";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { PROVIDERS, providerSetup } from "../../../../../../../../lib/connectors.ts";
import { OAUTH_PROVIDERS } from "../../../../../../../../lib/oauth.ts";
import {
  canSignIn,
  signInChoices,
  type SignInOptions,
} from "../../../../../../../../lib/sign-in-apps.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Add a connection" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Add a connection: pick the platform, then paste its credentials. Owners and admins only; anyone
 * else gets a 404, as for a brand they can't see.
 */
export default async function NewConnectionPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const { provider, oauth } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  if (provider !== undefined && !setup) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // One query at a time: they share the transaction's connection.
    const choices: Record<string, SignInOptions> = {};
    for (const p of setup ? [setup] : PROVIDERS) choices[p.id] = await signInChoices(tx, p.id);
    return { brand, choices };
  });
  if (!found) notFound();
  const { brand, choices } = found;
  const base = `/w/${ctx.workspace.slug}/b/${brand.id}/connections`;
  const apps = `/w/${ctx.workspace.slug}/settings/apps`;
  const family = setup ? OAUTH_PROVIDERS[setup.id]?.family : undefined;
  const offered = setup ? choices[setup.id] : undefined;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title={
          setup ? (
            <span className="flex items-center gap-3">
              <PlatformLogo platform={setup.id} name={setup.name} size={36} />
              <span className="min-w-0">Connect {setup.name}</span>
            </span>
          ) : (
            "Add a connection"
          )
        }
      />
      {setup ? (
        <Card className="flex max-w-xl flex-col gap-4">
          {family && offered && canSignIn(offered) ? (
            <OAuthSignIn
              choices={offered}
              provider={setup.id}
              family={family}
              slug={ctx.workspace.slug}
              brandId={brand.id}
              outcome={typeof oauth === "string" ? oauth : undefined}
            />
          ) : family ? (
            <p className="border-b border-sunken pb-4 text-sm text-text-2">
              {signInMissing(setup.id, setup.name)}{" "}
              <Link href={apps} className="text-action underline underline-offset-2">
                Apps
              </Link>
              .
            </p>
          ) : null}
          <p className="text-sm text-text-2">{setup.pasteHelp}</p>
          <p className="text-xs text-muted">
            Backcast checks the credentials with {setup.name}, then stores them encrypted.
            They&apos;re never shown again.
          </p>
          <CredentialsForm
            slug={ctx.workspace.slug}
            brandId={brand.id}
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
              tile={<PlatformLogo platform={p.id} name={p.name} />}
              detail={
                canSignIn(choices[p.id]) ? "Sign in or paste credentials" : "Paste credentials"
              }
            />
          ))}
        </LinkList>
      )}
    </>
  );
}

/** What to add in Apps before people can sign in to this platform instead of pasting. */
function signInMissing(provider: string, name: string): string {
  return OAUTH_PROVIDERS[provider]?.family === "google"
    ? "To sign in with Google instead of pasting, add a Google client in"
    : `To sign in with ${name} instead of pasting, add your ${name} app in`;
}
