import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { AppNeedsNote } from "../../../../../../../../components/app-needs.tsx";
import { CredentialsForm } from "../../../../../../../../components/credentials-form.tsx";
import { OAuthSignIn } from "../../../../../../../../components/oauth-sign-in.tsx";
import { appsRows, pasteLoginProviders } from "../../../../../../../../lib/app-rows.ts";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../lib/connectors.ts";
import { OAUTH_PROVIDERS, SHOP_DOMAIN } from "../../../../../../../../lib/oauth.ts";
import { canSignIn, signInChoices } from "../../../../../../../../lib/sign-in-apps.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Add a login" };

/**
 * Adds a workspace login from Integrations, with no brand (ADR 0010; EJ, 2026-12-16): signing in
 * through one of the workspace's apps where the platform has one set up, or an API key or token
 * pasted once (a Choozle API profile reaching every account it's added to). Either is proven
 * against the platform and sealed, then mapped to brands on the login's page. Owners and admins
 * only, as on a brand's Add a connection. A sheet or file is added per brand, by its link.
 */
export default async function NewLoginPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/settings/integrations/logins/new">) {
  const { slug } = await params;
  const { provider, oauth, shop } = await searchParams;
  const setup = typeof provider === "string" ? providerSetup(provider) : undefined;
  if (!setup || setup.source) notFound();
  const family = OAUTH_PROVIDERS[setup.id]?.family;
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) =>
    canManageConnections(role)
      ? { choices: family ? await signInChoices(tx, setup.id) : null }
      : null,
  );
  if (!found) notFound();
  const signIn = Boolean(family && found.choices && canSignIn(found.choices));
  // Offered here only where it's a login for every brand: signed in to, or a key pasted once.
  if (!signIn && !pasteLoginProviders().includes(setup.id)) notFound();
  const row = appsRows().find((r) => r.connectors.some((c) => c.provider === setup.id));
  const back = workspacePath(ctx.workspace.slug, `/settings/integrations#${row?.id ?? ""}`);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={back} className="text-action underline underline-offset-2">
            Integrations
          </Link>
        }
        title={`Add ${/^[AEIOU]/.test(setup.name) ? "an" : "a"} ${setup.name} login`}
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <p className="text-xs text-muted">
          A login for the whole workspace. Next, you choose which brand each account it reaches
          belongs to: nothing is connected until you do.
        </p>
        <AppNeedsNote provider={setup.id} />
        {signIn && family && found.choices ? (
          <OAuthSignIn
            choices={found.choices}
            provider={setup.id}
            family={family}
            slug={ctx.workspace.slug}
            outcome={typeof oauth === "string" ? oauth : undefined}
            shop={typeof shop === "string" && SHOP_DOMAIN.test(shop) ? shop : undefined}
          />
        ) : null}
        <CredentialsForm
          slug={ctx.workspace.slug}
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
      </Card>
    </>
  );
}
