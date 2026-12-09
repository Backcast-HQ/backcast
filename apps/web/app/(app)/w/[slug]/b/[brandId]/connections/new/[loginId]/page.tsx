import type { AccountInfo } from "@backcast/connectors-sdk";
import { getBrand, getLogin, listBrandConnections } from "@backcast/db";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import {
  AccountPicker,
  type PickableAccount,
} from "../../../../../../../../../components/account-picker.tsx";
import { PageHeader } from "../../../../../../../../../components/app-shell.tsx";
import { SheetWizard } from "../../../../../../../../../components/sheet-wizard.tsx";
import { failureMessage, loginAccounts } from "../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../lib/connectors.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Pick an account" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Step two of adding a connection: the accounts a saved login reaches, listed fresh from the
 * platform with the login's sealed credentials, for the person to pick one.
 */
export default async function PickAccountPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new/[loginId]">) {
  const { slug, brandId, loginId } = await params;
  if (!UUID.test(brandId) || !UUID.test(loginId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const [brand, login] = await Promise.all([getBrand(tx, brandId), getLogin(tx, loginId)]);
    if (!brand || !login) return null;
    return { brand, login, connections: await listBrandConnections(tx, brandId) };
  });
  const setup = found ? providerSetup(found.login.provider) : undefined;
  if (!found || !setup) notFound();
  const { brand, connections } = found;
  const base = `/w/${ctx.workspace.slug}/b/${brand.id}/connections`;

  if (setup.source === "table") {
    return (
      <>
        <PageHeader
          eyebrow={
            <Link href={base} className="underline-offset-2 hover:underline">
              {brand.name}: connections
            </Link>
          }
          title={`Connect a ${setup.name} tab`}
        />
        <Card className="flex max-w-3xl flex-col gap-4">
          <SheetWizard
            slug={ctx.workspace.slug}
            brandId={brand.id}
            provider={setup.id}
            loginId={loginId}
          />
        </Card>
      </>
    );
  }

  let accounts: AccountInfo[] | null = null;
  let error: string | null = null;
  try {
    accounts = await loginAccounts(connectDeps(ctx), setup, loginId);
  } catch (e) {
    unstable_rethrow(e);
    logFailure("list accounts", setup.id, e);
    error = failureMessage(e, setup.name);
  }
  const connected = new Set(
    connections.filter((c) => c.provider === setup.id).map((c) => c.externalAccountId),
  );
  const pickable: PickableAccount[] = (accounts ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    detail: [a.id, a.timeZone?.replaceAll("_", " "), a.currency].filter(Boolean).join(" · "),
    connected: connected.has(a.id),
  }));

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title={`Pick a ${setup.name} account`}
      />
      <Card className="flex max-w-xl flex-col gap-4">
        {error ? (
          <>
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
            <Button asChild variant="secondary" className="self-start">
              <Link href={`${base}/new?provider=${setup.id}`}>Enter the credentials again</Link>
            </Button>
          </>
        ) : pickable.length === 0 ? (
          <>
            <p className="text-sm text-text-2">
              {setup.name} lists no accounts for this login now. Its access may have changed.
            </p>
            <Button asChild variant="secondary" className="self-start">
              <Link href={`${base}/new?provider=${setup.id}`}>Enter the credentials again</Link>
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-text-2">
              The login reaches {pickable.length === 1 ? "this account" : "these accounts"}. Pick
              the one that belongs to {brand.name}.
            </p>
            <AccountPicker
              slug={ctx.workspace.slug}
              brandId={brand.id}
              provider={setup.id}
              loginId={loginId}
              accounts={pickable}
            />
          </>
        )}
      </Card>
    </>
  );
}
