import { getBrand } from "@backcast/db";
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
import { googleClient, OAUTH_PROVIDERS } from "../../../../../../../../lib/oauth.ts";
import { signInChoices, type SignInChoice } from "../../../../../../../../lib/sign-in-apps.ts";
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
    const choices: Record<string, SignInChoice[]> = {};
    for (const p of setup ? [setup] : PROVIDERS) choices[p.id] = await signInChoices(tx, p.id);
    return { brand, choices };
  });
  if (!found) notFound();
  const { brand, choices } = found;
  const base = `/w/${ctx.workspace.slug}/b/${brand.id}/connections`;
  const apps = `/w/${ctx.workspace.slug}/settings/apps`;
  const family = setup ? OAUTH_PROVIDERS[setup.id]?.family : undefined;
  const offered = setup ? (choices[setup.id] ?? []) : [];

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title={setup ? `Connect ${setup.name}` : "Add a connection"}
      />
      {setup ? (
        <Card className="flex max-w-xl flex-col gap-4">
          {family && offered.length > 0 ? (
            <OAuthSignIn
              choices={offered}
              provider={setup.id}
              family={family}
              slug={ctx.workspace.slug}
              brandId={brand.id}
              outcome={typeof oauth === "string" ? oauth : undefined}
            />
          ) : family && family !== "google" ? (
            <p className="border-b border-sunken pb-4 text-sm text-text-2">
              To sign in with {setup.name} instead of pasting, add your {setup.name} app in{" "}
              <Link href={apps} className="text-action underline underline-offset-2">
                Apps
              </Link>
              .
            </p>
          ) : setup.id === "google-ads" && googleClient() ? (
            <p className="border-b border-sunken pb-4 text-sm text-text-2">
              To sign in with Google instead of pasting, add a Google Ads developer token in{" "}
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
              detail={
                (choices[p.id]?.length ?? 0) > 0
                  ? "Sign in or paste credentials"
                  : "Paste credentials"
              }
            />
          ))}
        </LinkList>
      )}
    </>
  );
}
