import { getBrand, listLogins, SHOP_DOMAIN, type SavedLogin } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { LinkList, LinkListItem } from "../../../../../../../../components/list.tsx";
import { OAuthSignIn } from "../../../../../../../../components/oauth-sign-in.tsx";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { PROVIDERS, providerSetup } from "../../../../../../../../lib/connectors.ts";
import { OAUTH_PROVIDERS } from "../../../../../../../../lib/oauth.ts";
import {
  canSignIn,
  signInChoices,
  type SignInOptions,
} from "../../../../../../../../lib/sign-in-apps.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Add a connection" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Add a connection: pick the platform, then paste its credentials. Owners and admins only; anyone
 * else gets a 404, as for a brand they can't see.
 */
/** Enough to tell saved logins apart, as their labels can match. */
function savedDetail(login: SavedLogin, zone: string, locale: string | undefined): string {
  // Short, so it fits one line at 375 px.
  const when = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    month: "short",
    day: "numeric",
  }).format(new Date(login.updatedAt));
  const serves = login.connections === 1 ? "1 connection" : `${login.connections} connections`;
  if (login.status !== "ok") return `Sign in again below · ${serves}`;
  return `${when} · ${serves}`;
}

export default async function NewConnectionPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const { provider, oauth, shop } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  if (provider !== undefined && !setup) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // One query at a time: they share the transaction's connection.
    const choices: Record<string, SignInOptions> = {};
    for (const p of setup ? [setup] : PROVIDERS) choices[p.id] = await signInChoices(tx, p.id);
    const saved: SavedLogin[] = setup ? await listLogins(tx, setup.id) : [];
    return { brand, choices, saved };
  });
  if (!found) notFound();
  const { brand, choices, saved } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const apps = workspacePath(ctx.workspace.slug, `/settings/apps`);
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
        title={setup ? `Connect ${setup.name}` : "Add a connection"}
      />
      {setup ? (
        <div className="flex max-w-xl flex-col gap-4">
          {saved.length > 0 ? (
            <Card className="flex flex-col gap-3">
              <h2 className="font-display text-base font-semibold">Use a saved login</h2>
              <p className="text-sm text-text-2">
                The workspace already has {saved.length === 1 ? "a login" : "logins"} for{" "}
                {setup.name}. Pick accounts for {brand.name} with one, without signing in again.
              </p>
              <LinkList label="Saved logins">
                {saved.map((l) => (
                  <LinkListItem
                    key={l.id}
                    {...(l.status === "ok" ? { href: `${base}/new/${l.id}` } : {})}
                    name={l.label}
                    detail={savedDetail(l, brand.reportingTimeZone, locale)}
                  />
                ))}
              </LinkList>
            </Card>
          ) : null}
          <Card className="flex flex-col gap-4">
            {saved.length > 0 ? (
              <h2 className="font-display text-base font-semibold">Or add another login</h2>
            ) : null}
            {family === "google" && offered && canSignIn(offered) ? (
              <p className="text-sm text-text-2">
                Connecting other Google products too?{" "}
                <Link
                  href={`${base}/new/google?product=${setup.id}`}
                  className="text-action underline underline-offset-2"
                >
                  Connect several with one sign-in
                </Link>
                .
              </p>
            ) : null}
            {family && offered && canSignIn(offered) ? (
              <OAuthSignIn
                choices={offered}
                provider={setup.id}
                family={family}
                slug={ctx.workspace.slug}
                brandId={brand.id}
                outcome={typeof oauth === "string" ? oauth : undefined}
                shop={typeof shop === "string" && SHOP_DOMAIN.test(shop) ? shop : undefined}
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
              olderChoice={setup.olderChoice}
            />
          </Card>
        </div>
      ) : (
        <LinkList label="Platforms">
          {canSignIn(choices.ga4) ? (
            <LinkListItem
              href={`${base}/new/google`}
              name="Google, several products"
              detail="Pick GA4, Search Console, Ads and more, then sign in once"
            />
          ) : null}
          {PROVIDERS.map((p) => (
            <LinkListItem
              key={p.id}
              href={`${base}/new?provider=${p.id}`}
              name={p.name}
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
