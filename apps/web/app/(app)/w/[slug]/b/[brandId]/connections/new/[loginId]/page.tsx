import {
  AccessDeniedError,
  PermanentError,
  type DiscoveredAccounts,
} from "@backcast/connectors-sdk";
import {
  getBrand,
  getLogin,
  listBrandConnections,
  listLogins,
  loginBrandConnections,
} from "@backcast/db";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import {
  AccountPicker,
  TypedAccountForm,
} from "../../../../../../../../../components/account-picker.tsx";
import { ConnectHeader } from "../../../../../../../../../components/connect-header.tsx";
import {
  PageAccountsPicker,
  type PageWithInstagram,
} from "../../../../../../../../../components/page-accounts-picker.tsx";
import { HttpWizard } from "../../../../../../../../../components/http-wizard.tsx";
import { SheetWizard } from "../../../../../../../../../components/sheet-wizard.tsx";
import { connectStepTitle } from "../../../../../../../../../lib/connect-steps.ts";
import { failureMessage, loginDiscovery } from "../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../lib/connect-server.ts";
import { httpLoginSummary, presetEntries } from "../../../../../../../../../lib/http-source.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../../lib/connectors.ts";
import { pickLocale } from "../../../../../../../../../lib/locale.ts";
import { pickableAccounts } from "../../../../../../../../../lib/pickable-accounts.ts";
import { savedLoginDetail } from "../../../../../../../../../lib/saved-logins.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: connectStepTitle("Pick accounts", 3) };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why a Facebook Pages sign-in saved no Instagram login beside it (ADR 0046). */
function instagramSkipped(reason: string): string {
  return reason === "noaccounts"
    ? "None of these Pages has an Instagram professional account linked that Backcast can read. Link one in the Page's settings, then sign in again to add it."
    : "Instagram accounts couldn't be listed. Sign in with Meta again, approving the Instagram permissions, to add them here.";
}

/**
 * Step two of adding a connection: the accounts a saved login reaches, listed fresh from the
 * platform with the login's sealed credentials, for the person to tick every one that belongs to
 * the brand, or to type an ID the platform doesn't list. After a Facebook Pages sign-in, each Page
 * is listed with its linked Instagram account, from the Instagram login the same sign-in saved.
 */
export default async function PickAccountPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections/new/[loginId]">) {
  const { slug, brandId, loginId } = await params;
  if (!UUID.test(brandId) || !UUID.test(loginId)) notFound();
  const query = await searchParams;
  const instagramParam = typeof query.instagram === "string" ? query.instagram : "";
  const instagramId = UUID.test(instagramParam) ? instagramParam : null;
  const skip = typeof query.skip === "string" ? query.skip : "";
  const instagramSkip = skip.startsWith("instagram:") ? skip.slice("instagram:".length) : null;
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    const login = await getLogin(tx, loginId);
    if (!brand || !login) return null;
    // One query at a time: they share the transaction's connection.
    const connections = await listBrandConnections(tx, brandId);
    const served = await loginBrandConnections(tx, brandId, loginId);
    // When it was saved and what it serves, to tell it from others with the same label.
    const saved = (await listLogins(tx, login.provider)).find((l) => l.id === login.id);
    // The Instagram login a Facebook Pages sign-in saved beside this one.
    const instagram =
      login.provider === "facebook-pages" && instagramId ? await getLogin(tx, instagramId) : null;
    const instagramServed =
      instagram?.provider === "instagram"
        ? await loginBrandConnections(tx, brandId, instagram.id)
        : [];
    return {
      brand,
      login,
      connections,
      served,
      saved,
      instagram: instagram?.provider === "instagram" ? instagram : null,
      instagramServed,
    };
  });
  const setup = found ? providerSetup(found.login.provider) : undefined;
  if (!found || !setup) notFound();
  const { brand, login, connections, served, saved, instagram, instagramServed } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const target = { slug: ctx.workspace.slug, brandId: brand.id, provider: setup.id, loginId };

  if (setup.source === "request") {
    let summary: Awaited<ReturnType<typeof httpLoginSummary>> | null = null;
    let problem: string | null = null;
    try {
      summary = await httpLoginSummary(connectDeps(ctx), setup, loginId);
    } catch (e) {
      unstable_rethrow(e);
      logFailure("read login", setup.id, e);
      problem = failureMessage(e, setup.name);
    }
    return (
      <>
        <ConnectHeader
          brandName={brand.name}
          connections={base}
          step={3}
          title="Build an HTTP request"
        />
        <Card className="flex max-w-3xl min-w-0 flex-col gap-4">
          <p className="text-xs text-muted">
            Login: <span className="break-words text-text-2">{login.label}</span>
            {saved ? ` · saved ${savedLoginDetail(saved, brand.reportingTimeZone, locale)}` : null}
          </p>
          {summary ? (
            <HttpWizard
              slug={ctx.workspace.slug}
              brandId={brand.id}
              provider={setup.id}
              loginId={loginId}
              origin={summary.origin}
              secretNames={summary.secretNames}
              start={presetEntries(summary)}
              brandZone={brand.reportingTimeZone}
              zones={Intl.supportedValuesOf("timeZone")}
            />
          ) : (
            <Alert tone="danger" role="alert">
              {problem}
            </Alert>
          )}
        </Card>
      </>
    );
  }

  if (setup.source === "table") {
    return (
      <>
        <ConnectHeader
          brandName={brand.name}
          connections={base}
          step={3}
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
  const mine = connections.filter((c) => c.provider === setup.id);
  const connected = new Set(mine.map((c) => c.externalAccountId));
  // Connected with this very login: ticking it again would change nothing.
  const servedIds = new Set(served);
  const withLogin = new Set(
    mine.filter((c) => servedIds.has(c.id)).map((c) => c.externalAccountId),
  );
  const pickable = pickableAccounts(
    setup,
    discovered?.accounts ?? [],
    brand.reportingTimeZone,
    connected,
    withLogin,
  );
  // Each Page with the Instagram account linked to it, when the sign-in saved an Instagram login.
  let pages: PageWithInstagram[] | null = null;
  let instagramNote = instagramSkip === null ? null : instagramSkipped(instagramSkip);
  const instagramSetup = instagram ? providerSetup("instagram") : undefined;
  if (instagram && instagramSetup && pickable.length > 0) {
    try {
      const linked = await loginDiscovery(connectDeps(ctx), instagramSetup, instagram.id);
      const ownIds = new Set(instagramServed);
      const mineIg = connections.filter((c) => c.provider === "instagram");
      const accounts = pickableAccounts(
        instagramSetup,
        linked.accounts,
        brand.reportingTimeZone,
        new Set(mineIg.map((c) => c.externalAccountId)),
        new Set(mineIg.filter((c) => ownIds.has(c.id)).map((c) => c.externalAccountId)),
      );
      pages = pickable.map((page) => {
        const info = linked.accounts.find((a) => a.parentId === page.id);
        return { page, instagram: accounts.find((a) => a.id === info?.id) ?? null };
      });
    } catch (e) {
      unstable_rethrow(e);
      logFailure("list accounts", "instagram", e);
      instagramNote = instagramSkipped("failed");
    }
  }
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
      <ConnectHeader
        brandName={brand.name}
        connections={base}
        step={3}
        title={`Pick ${setup.name} accounts`}
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <p className="text-xs text-muted">
          Login: <span className="break-words text-text-2">{login.label}</span>
          {saved ? ` · saved ${savedLoginDetail(saved, brand.reportingTimeZone, locale)}` : null}
        </p>
        {setup.pickHelp && !error ? <p className="text-sm text-text-2">{setup.pickHelp}</p> : null}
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
            {pages ? (
              <p className="text-sm text-text-2">
                The login reaches {pickable.length === 1 ? "this Page" : "these Pages"}. Tick each
                one that belongs to {brand.name}, and its Instagram account to connect that too:
                each becomes its own connection, reported on its own.
              </p>
            ) : (
              <p className="text-sm text-text-2">
                The login reaches {pickable.length === 1 ? "this account" : "these accounts"}. Tick
                each one that belongs to {brand.name}: each becomes its own connection.
              </p>
            )}
            {pages && instagram ? (
              <PageAccountsPicker
                slug={ctx.workspace.slug}
                brandId={brand.id}
                pageLoginId={loginId}
                instagramLoginId={instagram.id}
                pages={pages}
              />
            ) : (
              <AccountPicker {...target} accounts={pickable} />
            )}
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
        {instagramNote && !error ? (
          <Alert tone="info" role="status">
            <strong className="font-semibold">Instagram.</strong> {instagramNote}
          </Alert>
        ) : null}
        {error ? null : typed}
      </Card>
    </>
  );
}
