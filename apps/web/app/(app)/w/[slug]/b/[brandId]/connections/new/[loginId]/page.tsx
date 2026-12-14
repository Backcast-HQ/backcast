import {
  AccessDeniedError,
  PermanentError,
  type DiscoveredAccounts,
} from "@backcast/connectors-sdk";
import { getBrand, getLogin, listBrandConnections } from "@backcast/db";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import {
  AccountPicker,
  TypedAccountForm,
  type PickableAccount,
} from "../../../../../../../../../components/account-picker.tsx";
import { PageHeader } from "../../../../../../../../../components/app-shell.tsx";
import { PlatformLogo } from "../../../../../../../../../components/platform-logo.tsx";
import { SheetWizard } from "../../../../../../../../../components/sheet-wizard.tsx";
import { failureMessage, loginDiscovery } from "../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../lib/connectors.ts";
import { otherDaysZone } from "../../../../../../../../../lib/days-zone.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Pick accounts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Step two of adding a connection: the accounts a saved login reaches, listed fresh from the
 * platform with the login's sealed credentials, for the person to tick every one that belongs to
 * the brand, or to type an ID the platform doesn't list.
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
  const { brand, login, connections } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const target = { slug: ctx.workspace.slug, brandId: brand.id, provider: setup.id, loginId };

  if (setup.source === "table") {
    return (
      <>
        <PageHeader
          eyebrow={
            <Link href={base} className="underline-offset-2 hover:underline">
              {brand.name}: connections
            </Link>
          }
          title={setup.id === "csv" ? "Connect a CSV file" : `Connect a ${setup.name} tab`}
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

  let discovered: DiscoveredAccounts | null = null;
  let error: string | null = null;
  // The platform answered but wouldn't list: an account can still be typed and checked.
  let refused = false;
  try {
    discovered = await loginDiscovery(connectDeps(ctx), setup, loginId);
  } catch (e) {
    unstable_rethrow(e);
    logFailure("list accounts", setup.id, e);
    if (setup.typedId && (e instanceof AccessDeniedError || e instanceof PermanentError)) {
      refused = true;
    } else {
      error = failureMessage(e, setup.name);
    }
  }
  const connected = new Set(
    connections.filter((c) => c.provider === setup.id).map((c) => c.externalAccountId),
  );
  const brandZone = brand.reportingTimeZone;
  const pickable: PickableAccount[] = (discovered?.accounts ?? []).map((a) => {
    // A connection made in the brand's zone (HubSpot) is on the brand's days whatever the account.
    const other = setup.brandZone ? null : otherDaysZone(setup.connector, a.timeZone, brandZone);
    return {
      id: a.id,
      name: a.name,
      detail: [a.id, a.timeZone?.replaceAll("_", " "), a.currency].filter(Boolean).join(" · "),
      zoneNote: other
        ? `Counts its days in ${other.replaceAll("_", " ")}, not the brand's ${brandZone.replaceAll("_", " ")}.`
        : null,
      connected: connected.has(a.id),
    };
  });
  const offZone = pickable.some((a) => a.zoneNote !== null);
  const leftOut = discovered?.rejected.length ?? 0;
  const again = (
    <Button asChild variant="secondary" className="self-start">
      <Link href={`${base}/new?provider=${setup.id}`}>Sign in or paste credentials again</Link>
    </Button>
  );
  const typed = setup.typedId ? (
    <TypedAccountForm
      {...target}
      label={setup.typedId.label}
      help={setup.typedId.help}
      open={!error && pickable.length === 0}
    />
  ) : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            <PlatformLogo platform={setup.id} name={setup.name} size={36} />
            <span className="min-w-0">Pick {setup.name} accounts</span>
          </span>
        }
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <p className="text-xs text-muted">
          Login: <span className="break-words text-text-2">{login.label}</span>
        </p>
        {error ? (
          <>
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
            {again}
          </>
        ) : pickable.length === 0 ? (
          <section aria-labelledby="no-accounts" className="flex flex-col gap-3">
            <h2 id="no-accounts" className="font-display text-base font-semibold">
              {refused
                ? `${setup.name} wouldn't list the accounts for this login`
                : `${setup.name} listed no accounts for this login`}
            </h2>
            <p className="text-sm text-text-2">{setup.emptyHelp}</p>
            {leftOut > 0 ? (
              <p className="text-sm text-text-2">
                It listed {leftOut} {leftOut === 1 ? "account" : "accounts"} Backcast couldn&apos;t
                read, with no ID or name it could use.
              </p>
            ) : null}
            {again}
          </section>
        ) : (
          <>
            <p className="text-sm text-text-2">
              The login reaches {pickable.length === 1 ? "this account" : "these accounts"}. Tick
              each one that belongs to {brand.name}: each becomes its own connection.
            </p>
            <AccountPicker {...target} accounts={pickable} />
            {offZone ? (
              // Said once at connect time, where it can still be acted on (ADR 0028).
              <p className="text-sm text-text-2">
                Each day an account reports counts as the brand&apos;s day of the same date, so
                where you can, pick one in the brand&apos;s time zone.{" "}
                <a
                  href="https://docs.backcasthq.com/how-to/time-zones"
                  className="text-action underline underline-offset-2"
                >
                  How Backcast counts days
                </a>
              </p>
            ) : null}
          </>
        )}
        {error ? null : typed}
      </Card>
    </>
  );
}
