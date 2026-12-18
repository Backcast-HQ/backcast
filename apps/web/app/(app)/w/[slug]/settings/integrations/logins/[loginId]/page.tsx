import type { DiscoveredAccounts } from "@backcast/connectors-sdk";
import { getLogin, listBrands, providerConnections } from "@backcast/db";
import { Alert, Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { AccountMapper } from "../../../../../../../../components/account-mapper.tsx";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { RemoveLogin } from "../../../../../../../../components/remove-login.tsx";
import { pasteLoginProviders } from "../../../../../../../../lib/app-rows.ts";
import { failureMessage, loginDiscovery } from "../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../lib/connectors.ts";
import { revokeAccess } from "../../../../../../../../lib/revoke-access.ts";
import { OAUTH_PROVIDERS } from "../../../../../../../../lib/oauth.ts";
import { canSignIn, signInChoices } from "../../../../../../../../lib/sign-in-apps.ts";
import { brandChoices, connectedIn } from "../../../../../../../../lib/login-mapping.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Map accounts to brands" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One workspace login, from Integrations: the accounts it reaches, listed fresh from the platform,
 * each with the brand it belongs to (ADR 0010, "Adding a login"; EJ, 2026-12-16). Choosing a brand
 * connects the account there with this login, or adds the login to the brand's existing connection
 * to it. Opened again later, after a new brand is added, to map the accounts still left. Owners and
 * admins only.
 */
export default async function LoginPage({
  params,
}: PageProps<"/w/[slug]/settings/integrations/logins/[loginId]">) {
  const { slug, loginId } = await params;
  if (!UUID.test(loginId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const login = await getLogin(tx, loginId);
    if (!login) return null;
    // One query at a time: they share the transaction's connection.
    const brands = await listBrands(tx);
    const connections = await providerConnections(tx, login.provider, login.id);
    const signIn = OAUTH_PROVIDERS[login.provider]
      ? canSignIn(await signInChoices(tx, login.provider))
      : false;
    return { login, brands, connections, signIn };
  });
  const setup = found ? providerSetup(found.login.provider) : undefined;
  // A spreadsheet's or file's login is used per brand, by its link: nothing to map here.
  if (!found || !setup || setup.source) notFound();
  const { login, brands, connections, signIn } = found;
  const integrations = workspacePath(ctx.workspace.slug, `/settings/integrations`);
  const again =
    signIn || pasteLoginProviders().includes(setup.id)
      ? workspacePath(ctx.workspace.slug, `/settings/integrations/logins/new?provider=${setup.id}`)
      : null;

  let discovered: DiscoveredAccounts | null = null;
  let error: string | null = null;
  if (login.status === "ok") {
    try {
      discovered = await loginDiscovery(connectDeps(ctx), setup, loginId);
    } catch (e) {
      unstable_rethrow(e);
      logFailure("list accounts", setup.id, e);
      error = failureMessage(e, setup.name);
    }
  }
  const served = connections.filter((c) => c.servedByLogin);
  const accounts = (discovered?.accounts ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    connectedIn: connectedIn(a.id, connections),
    choices: brandChoices(a.id, brands, connections),
  }));

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={integrations} className="text-action underline underline-offset-2">
            Integrations
          </Link>
        }
        title={`Map ${setup.name} accounts`}
      />
      <Card className="flex max-w-3xl flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 font-display text-base font-semibold break-words">
            {login.label}
          </h2>
          {login.status === "ok" ? null : <Badge tone="warning">Needs reconnecting</Badge>}
        </div>
        <p className="text-sm text-text-2">
          {served.length === 0
            ? "A login for the whole workspace. It serves no connections yet."
            : `A login for the whole workspace. It serves ${served.length} ${
                served.length === 1 ? "connection" : "connections"
              }: ${served.map((c) => `${c.name} for ${c.brandName}`).join(", ")}.`}
        </p>
        {login.status !== "ok" ? (
          <Alert tone="warning">
            {setup.name} refused this login, so it can&apos;t list accounts or sync.{" "}
            {again ? (
              <Link href={again} className="text-action underline underline-offset-2">
                {signIn ? "Sign in again" : "Paste its credentials again"}
              </Link>
            ) : (
              "Sign in again from a brand's Connections"
            )}{" "}
            to fix every connection it serves at once.
          </Alert>
        ) : error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : brands.length === 0 ? (
          <p className="text-sm text-text-2">
            Add a brand first, then come back here to map this login&apos;s accounts to it.
          </p>
        ) : accounts.length === 0 ? (
          <p className="text-sm text-text-2">{setup.emptyHelp}</p>
        ) : (
          <>
            <p className="text-sm text-text-2">
              The login reaches {accounts.length === 1 ? "this account" : "these accounts"}. Choose
              the brand each one belongs to: it becomes that brand&apos;s connection, or this login
              is added to the brand&apos;s connection to it. Nothing is connected until you choose{" "}
              <strong>Map accounts</strong>, and you can come back after adding a brand.
            </p>
            <AccountMapper slug={ctx.workspace.slug} loginId={login.id} accounts={accounts} />
          </>
        )}
      </Card>
      <Card className="flex max-w-3xl flex-col gap-2">
        <h2 className="font-display text-base font-semibold">Remove this login</h2>
        <RemoveLogin
          slug={ctx.workspace.slug}
          loginId={login.id}
          label={login.label}
          platform={setup.name}
          revoke={revokeAccess(login.provider)}
          leftWithout={connections
            .filter((c) => c.servedByLogin && c.logins === 1)
            .map((c) => `${c.name} for ${c.brandName}`)}
        />
      </Card>
    </>
  );
}
