import {
  getBrand,
  listHiddenConnectors,
  listLogins,
  SHOP_DOMAIN,
  type SavedLogin,
} from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppNeedsNote } from "../../../../../../../../components/app-needs.tsx";
import { ConnectHeader } from "../../../../../../../../components/connect-header.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { HttpLoginForm } from "../../../../../../../../components/http-login-form.tsx";
import { LinkList, LinkListItem, PlatformTile } from "../../../../../../../../components/list.tsx";
import { OAuthSignIn } from "../../../../../../../../components/oauth-sign-in.tsx";
import { connectStepTitle } from "../../../../../../../../lib/connect-steps.ts";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { betaNote, isBeta } from "../../../../../../../../lib/connector-beta.ts";
import { PROVIDERS, providerSetup } from "../../../../../../../../lib/connectors.ts";
import { GOOGLE_PRODUCTS, OAUTH_PROVIDERS } from "../../../../../../../../lib/oauth.ts";
import { GOOGLE_SEVERAL } from "../../../../../../../../lib/platform-tiles.ts";
import {
  canSignIn,
  signInChoices,
  type SignInOptions,
} from "../../../../../../../../lib/sign-in-apps.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { savedLoginDetail } from "../../../../../../../../lib/saved-logins.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

/** Step one picks the platform; step two, at `?provider=`, signs in or pastes for it. */
export async function generateMetadata({
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new">): Promise<Metadata> {
  const { provider } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  return {
    title: setup
      ? connectStepTitle(`Connect ${setup.name}`, 2)
      : connectStepTitle("Add a connection", 1),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Add a connection: pick the platform, then sign in or paste its credentials. Owners and admins only; anyone
 * else gets a 404, as for a brand they can't see. The picker leaves out the connectors the
 * workspace hid on its Integrations page; a link straight to one (`?provider=`, as reconnecting a store
 * uses) still opens, so its existing connections can be signed in again.
 */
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
    const hidden = new Set(setup ? [] : await listHiddenConnectors(tx));
    const offered = setup ? [setup] : PROVIDERS.filter((p) => !hidden.has(p.id));
    const choices: Record<string, SignInOptions> = {};
    for (const p of offered) choices[p.id] = await signInChoices(tx, p.id);
    const saved: SavedLogin[] = setup ? await listLogins(tx, setup.id) : [];
    // "Google, several products" signs in through a Google client, and offers the shown ones.
    const google = setup ? undefined : await signInChoices(tx, "ga4");
    const googleProducts = GOOGLE_PRODUCTS.filter((p) => !hidden.has(p)).length;
    return { brand, choices, saved, platforms: offered, google, googleProducts };
  });
  if (!found) notFound();
  const { brand, choices, saved, platforms, google, googleProducts } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const apps = workspacePath(ctx.workspace.slug, `/settings/integrations`);
  const family = setup ? OAUTH_PROVIDERS[setup.id]?.family : undefined;
  const offered = setup ? choices[setup.id] : undefined;
  // Signing in is the way offered first; pasting stays a click away.
  const signIn = Boolean(family && offered && canSignIn(offered));

  return (
    <>
      <ConnectHeader
        brandName={brand.name}
        connections={base}
        step={setup ? 2 : 1}
        title={setup ? `Connect ${setup.name}` : "Add a connection"}
      />
      {setup ? (
        <div className="flex max-w-xl flex-col gap-4">
          {isBeta(setup.id) ? (
            <p className="text-sm text-text-2">
              {betaNote(setup.name)}{" "}
              <a
                href="https://github.com/Backcast-HQ/backcast/issues/new"
                className="text-action underline underline-offset-2"
              >
                Report a difference
              </a>
              .
            </p>
          ) : null}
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
                    detail={
                      // Wraps rather than cutting off at 375 px: the time tells them apart.
                      <span className="whitespace-normal">
                        {savedLoginDetail(l, brand.reportingTimeZone, locale)}
                      </span>
                    }
                  />
                ))}
              </LinkList>
            </Card>
          ) : null}
          <Card className="flex flex-col gap-4">
            {saved.length > 0 ? (
              <h2 className="font-display text-base font-semibold">Or add another login</h2>
            ) : null}
            <AppNeedsNote provider={setup.id} />
            {family === "google" && signIn ? (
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
            {family && offered && signIn ? (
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
                  Integrations
                </Link>
                .
              </p>
            ) : null}
            {setup.source === "request" ? (
              <HttpLoginForm slug={ctx.workspace.slug} brandId={brand.id} provider={setup.id}>
                <p className="text-sm text-text-2">{setup.pasteHelp}</p>
                <p className="text-xs text-muted">
                  Backcast stores the secrets encrypted and only ever sends them to the API&apos;s
                  origin. They&apos;re never shown again, and nothing is sent until you test a
                  request.
                </p>
              </HttpLoginForm>
            ) : (
              <CredentialsForm
                slug={ctx.workspace.slug}
                brandId={brand.id}
                provider={setup.id}
                fields={setup.fields.map(({ normalize: _server, ...field }) => field)}
                olderChoice={setup.olderChoice}
                collapsed={signIn}
              >
                <p className="text-sm text-text-2">{setup.pasteHelp}</p>
                <p className="text-xs text-muted">
                  Backcast checks the credentials with {setup.name}, then stores them encrypted.
                  They&apos;re never shown again.
                </p>
              </CredentialsForm>
            )}
          </Card>
        </div>
      ) : (
        <LinkList label="Platforms">
          {googleProducts > 0 && canSignIn(google) ? (
            <LinkListItem
              href={`${base}/new/google`}
              tile={<PlatformTile provider={GOOGLE_SEVERAL} name="Google, several products" />}
              name="Google, several products"
              detail="Pick GA4, Search Console, Ads and more, then sign in once"
            />
          ) : null}
          {platforms.map((p) => (
            <LinkListItem
              key={p.id}
              href={`${base}/new?provider=${p.id}`}
              tile={<PlatformTile provider={p.id} name={p.name} />}
              name={p.name}
              badge={isBeta(p.id) ? "Beta" : undefined}
              detail={
                canSignIn(choices[p.id]) ? "Sign in or paste credentials" : "Paste credentials"
              }
            />
          ))}
        </LinkList>
      )}
      {!setup && platforms.length < PROVIDERS.length ? (
        <p className="text-sm text-text-2">
          {PROVIDERS.length - platforms.length === 1
            ? "1 platform is hidden in this workspace. Show it again under"
            : `${PROVIDERS.length - platforms.length} platforms are hidden in this workspace. Show them again under`}{" "}
          <Link href={apps} className="text-action underline underline-offset-2">
            Integrations
          </Link>
          .
        </p>
      ) : null}
    </>
  );
}

/** What to add in Integrations before people can sign in to this platform instead of pasting. */
function signInMissing(provider: string, name: string): string {
  return OAUTH_PROVIDERS[provider]?.family === "google"
    ? "To sign in with Google instead of pasting, add a Google client in"
    : `To sign in with ${name} instead of pasting, add your ${name} app in`;
}
