import { getBrand, getLogin, listBrandConnections, type LoginSummary } from "@backcast/db";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ConnectHeader } from "../../../../../../../../../../components/connect-header.tsx";
import {
  GoogleAccountsPicker,
  type GoogleProductAccounts,
} from "../../../../../../../../../../components/google-accounts-picker.tsx";
import { connectStepTitle } from "../../../../../../../../../../lib/connect-steps.ts";
import { failureMessage, loginDiscovery } from "../../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../../lib/connectors.ts";
import { GOOGLE_PRODUCTS } from "../../../../../../../../../../lib/oauth.ts";
import { skippedProduct } from "../../../../../../../../../../lib/oauth-copy.ts";
import { pickableAccounts } from "../../../../../../../../../../lib/pickable-accounts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: connectStepTitle("Pick Google accounts", 3) };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A product that can't be picked here, and what to do instead. */
interface Aside {
  key: string;
  name: string;
  message: string;
  /** Where to go on with it: its own picker, or the chooser to sign in again. */
  href: string;
  action: string;
}

/**
 * "Connect Google"'s second step: the logins one sign-in saved, a product each, with the accounts
 * each lists fresh from Google, in one form. Products Google didn't grant, or that list nothing
 * or fail, say why; Sheets, which connects a tab at a time, links to its own wizard.
 */
export default async function GoogleAccountsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new/google/accounts">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const query = await searchParams;
  const loginIds = [...new Set([query.login ?? []].flat())].filter((id) => UUID.test(id));
  const skips = [query.skip ?? []]
    .flat()
    .map((s) => s.split(":"))
    .filter(([p, reason]) => p && reason && GOOGLE_PRODUCTS.includes(p));
  if (loginIds.length > GOOGLE_PRODUCTS.length || skips.length > GOOGLE_PRODUCTS.length) {
    notFound();
  }
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // One query at a time: they share the transaction's connection.
    const logins: LoginSummary[] = [];
    for (const id of loginIds) {
      const login = await getLogin(tx, id);
      if (login && GOOGLE_PRODUCTS.includes(login.provider)) logins.push(login);
    }
    return { brand, logins, connections: await listBrandConnections(tx, brandId) };
  });
  if (!found) notFound();
  const { brand, logins, connections } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const deps = connectDeps(ctx);

  const asides: Aside[] = skips.map(([product = "", reason = ""]) => {
    const name = providerSetup(product)?.name ?? product;
    return {
      key: `skip-${product}`,
      name,
      message: skippedProduct(name, reason),
      href: `${base}/new/google?product=${product}`,
      action: `Sign in again for ${name}`,
    };
  });
  const groups: GoogleProductAccounts[] = [];
  // Listed one product after another, in the chooser's order: they share one Google grant.
  const ordered = [...logins].sort(
    (a, b) => GOOGLE_PRODUCTS.indexOf(a.provider) - GOOGLE_PRODUCTS.indexOf(b.provider),
  );
  for (const login of ordered) {
    const setup = providerSetup(login.provider);
    if (!setup) continue;
    const own = { href: `${base}/new/${login.id}`, key: login.id, name: setup.name };
    if (setup.source === "table") {
      asides.push({
        ...own,
        message: `Signed in. ${setup.name} connects one tab at a time, from its own page.`,
        action: `Connect a ${setup.name} tab`,
      });
      continue;
    }
    try {
      const { accounts } = await loginDiscovery(deps, setup, login.id);
      if (accounts.length === 0) {
        asides.push({ ...own, message: setup.emptyHelp, action: `Open ${setup.name}'s page` });
        continue;
      }
      const connected = new Set(
        connections.filter((c) => c.provider === setup.id).map((c) => c.externalAccountId),
      );
      groups.push({
        loginId: login.id,
        name: setup.name,
        accounts: pickableAccounts(setup, accounts, brand.reportingTimeZone, connected),
      });
    } catch (e) {
      unstable_rethrow(e);
      logFailure("list accounts", setup.id, e);
      asides.push({
        ...own,
        message: failureMessage(e, setup.name),
        action: `Open ${setup.name}'s page`,
      });
    }
  }

  return (
    <>
      <ConnectHeader
        brandName={brand.name}
        connections={base}
        step={3}
        title="Pick Google accounts"
      />
      <Card className="flex max-w-xl flex-col gap-4">
        {asides.map((a) => (
          <section key={a.key} aria-label={a.name} className="flex flex-col gap-2">
            <Alert tone={a.key.startsWith("skip-") ? "warning" : "info"} role="status">
              <strong className="font-semibold">{a.name}.</strong> {a.message}
            </Alert>
            <Button asChild variant="secondary" size="sm" className="self-start">
              <Link href={a.href}>{a.action}</Link>
            </Button>
          </section>
        ))}
        {groups.length > 0 ? (
          <>
            <p className="text-sm text-text-2">
              Tick each account that belongs to {brand.name}, for every product: each becomes its
              own connection.
            </p>
            <GoogleAccountsPicker slug={ctx.workspace.slug} brandId={brand.id} products={groups} />
          </>
        ) : asides.length === 0 ? (
          <p className="text-sm text-text-2">
            Nothing was signed in.{" "}
            <Link href={`${base}/new/google`} className="text-action underline underline-offset-2">
              Connect Google
            </Link>{" "}
            to start again.
          </p>
        ) : null}
      </Card>
    </>
  );
}
