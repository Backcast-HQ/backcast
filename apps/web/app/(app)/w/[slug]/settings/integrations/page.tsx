import {
  connectionCountsByProvider,
  listHiddenConnectors,
  listLogins,
  listPlatformApps,
  type PlatformApp,
  type PlatformAppKind,
  type SavedLogin,
} from "@backcast/db";
import { Badge, Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { AppsTable } from "../../../../../../components/apps-table.tsx";
import { ConnectorVisibility } from "../../../../../../components/connector-visibility.tsx";
import {
  AddAppButton,
  AppHelp,
  EditAppButton,
  RemoveAppButton,
} from "../../../../../../components/platform-app-dialogs.tsx";
import {
  connectorDocsUrl,
  issueUrl,
  type PlatformWithoutApi,
} from "../../../../../../lib/app-models.ts";
import {
  appsRowDetail,
  appsRows,
  appsRowStatus,
  linkOnly,
  loginTally,
  pasteLoginProviders,
  type AppsRow,
} from "../../../../../../lib/app-rows.ts";
import { providerSetup } from "../../../../../../lib/connectors.ts";
import { redirectUri } from "../../../../../../lib/oauth-server.ts";
import { googleClient } from "../../../../../../lib/oauth.ts";
import { APP_KINDS, canManageApps } from "../../../../../../lib/platform-app-forms.ts";
import { shopifyWebhookUrl } from "../../../../../../lib/shopify-webhooks.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Integrations" };

/**
 * The workspace's own platform apps: the Google clients, Meta apps and Shopify apps people sign in
 * through, as a table of platforms that each open to their apps. Any number of each, so one app
 * can serve every brand, or each brand its own. A platform with no app says what it takes instead:
 * its workspace logins, or a file's link per brand (`appsRowStatus`). Owners and
 * admins add and remove them; secrets are never shown again. Google Ads signs in through a Google
 * client: Google retired developer tokens, and 0069 dropped the ones added before. Each panel also
 * has a switch per connector that shows or hides it on the workspace's "Add a connection" screens
 * (0081); hiding one leaves its connections as they are.
 */
export default async function IntegrationsPage({
  params,
}: PageProps<"/w/[slug]/settings/integrations">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  // One query at a time: they share the transaction's connection.
  const { apps, hidden, counts, logins, role } = await inWorkspace(ctx, async (tx, role) => ({
    apps: await listPlatformApps(tx),
    hidden: new Set(await listHiddenConnectors(tx)),
    counts: await connectionCountsByProvider(tx),
    logins: await listLogins(tx),
    role,
  }));
  const editable = canManageApps(role);
  const workspaceId = ctx.workspace.id;
  const serverGoogle = googleClient() !== null;

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Integrations" />
      <p className="max-w-[65ch] text-sm text-text-2">
        Every platform Backcast connects to, and where it stands. Add your own platform apps so
        people connect accounts by signing in instead of pasting tokens: one for every brand, or one
        for each, and when there&apos;s more than one, people pick which to sign in through.{" "}
        <a
          href="https://docs.backcasthq.com/how-to/add-platform-apps"
          className="text-action underline underline-offset-2"
        >
          How to set up each app
        </a>
      </p>
      {editable ? null : (
        <p className="text-sm text-text-2">
          Only owners and admins can add or change apps, or show and hide connectors.
        </p>
      )}
      <AppsTable
        rows={appsRows().map((row) => {
          const ofKind = row.app ? apps.filter((a) => a.kind === row.app) : [];
          return {
            id: row.id,
            name: row.name,
            tile: row.tile,
            detail: appsRowDetail(row, hidden),
            status: appsRowStatus(row, {
              apps: ofKind.length,
              serverGoogleClient: serverGoogle,
              logins: loginTally(row, logins),
            }),
            panel: row.noApi ? (
              <NoApiPanel platform={row.noApi} />
            ) : (
              <div className="flex flex-col gap-4">
                {row.app ? (
                  <PlatformPanel
                    row={row}
                    kind={row.app}
                    apps={ofKind}
                    slug={ctx.workspace.slug}
                    workspaceId={workspaceId}
                    editable={editable}
                    serverGoogle={serverGoogle}
                  />
                ) : (
                  <NoAppPanel row={row} />
                )}
                {linkOnly(row) ? null : (
                  <LoginsPanel
                    row={row}
                    logins={logins}
                    slug={ctx.workspace.slug}
                    editable={editable}
                    // Signing in needs an app (or, for Google, this server's own client).
                    signIn={ofKind.length > 0 || (row.app === "google" && serverGoogle)}
                  />
                )}
                <div className="border-t border-sunken pt-4">
                  <ConnectorVisibility
                    slug={ctx.workspace.slug}
                    editable={editable}
                    items={row.connectors.map((c) => ({
                      provider: c.provider,
                      name: c.name,
                      shown: !hidden.has(c.provider),
                      connections: counts[c.provider] ?? 0,
                    }))}
                  />
                </div>
              </div>
            ),
          };
        })}
      />
    </>
  );
}

const serves = (n: number) => (n === 1 ? "Serves 1 connection" : `Serves ${n} connections`);

/**
 * The workspace's logins for a row's connectors (ADR 0010): each a link to map the accounts it
 * reaches to brands, with whether it needs reconnecting and how many connections it serves. A
 * login is added from here too: signed in to where the platform has an app set up, or a key
 * pasted once for every brand (Choozle, HubSpot). A sheet's or a
 * file's login is used per brand, by its link, so it isn't listed.
 */
function LoginsPanel({
  row,
  logins,
  slug,
  editable,
  signIn,
}: {
  row: AppsRow;
  logins: readonly SavedLogin[];
  slug: string;
  editable: boolean;
  /** Whether people can sign in to the row's platform here: it has an app set up. */
  signIn: boolean;
}) {
  const connectors = row.connectors.filter((c) => !providerSetup(c.provider)?.source);
  const mine = logins.filter((l) => connectors.some((c) => c.provider === l.provider));
  // Added here: by signing in where an app is set up, or by a key pasted once (Choozle, HubSpot).
  const addable = connectors.filter((c) => signIn || pasteLoginProviders().includes(c.provider));
  const name = (provider: string) => connectors.find((c) => c.provider === provider)?.name ?? "";
  const several = connectors.length > 1;
  return (
    <section
      aria-labelledby={`${row.id}-logins`}
      className="flex flex-col gap-3 border-t border-sunken pt-4"
    >
      <h3 id={`${row.id}-logins`} className="text-sm font-semibold">
        Logins
      </h3>
      {mine.length === 0 ? (
        <p className="text-sm text-text-2">
          No {row.name} logins yet.{" "}
          {addable.length > 0
            ? "Add one here, once for every brand it reaches, or from a brand's Connections."
            : "They're added when someone signs in or pastes credentials in a brand's Connections."}
        </p>
      ) : (
        <ul
          aria-label={`${row.name} logins`}
          className="flex flex-col divide-y divide-border border-y border-border"
        >
          {mine.map((l) => (
            <li
              key={l.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium break-words">{l.label}</span>
                  {l.status === "ok" ? null : <Badge tone="warning">Needs reconnecting</Badge>}
                </span>
                <span className="text-xs text-muted">
                  {several ? `${name(l.provider)} · ` : ""}
                  {serves(l.connections)}
                </span>
              </div>
              {editable ? (
                <Button asChild variant="secondary" className="self-start sm:self-auto">
                  <Link
                    href={workspacePath(slug, `/settings/integrations/logins/${l.id}`)}
                    aria-label={`Map accounts for ${l.label}`}
                  >
                    Map accounts
                  </Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editable
        ? addable.map((c) => (
            <Button key={c.provider} asChild variant="secondary" className="self-start">
              <Link
                href={workspacePath(
                  slug,
                  `/settings/integrations/logins/new?provider=${c.provider}`,
                )}
              >
                Add {/^[AEIOU]/.test(c.name) ? "an" : "a"} {c.name} login
              </Link>
            </Button>
          ))
        : null}
    </section>
  );
}

/** Links to each connector's ways in, on the docs site. */
function DocsLinks({ row }: { row: AppsRow }) {
  return (
    <p className="text-xs text-muted">
      Ways to connect, recommended first, in the docs:{" "}
      {row.connectors.map((c, i) => (
        <span key={c.provider}>
          {i > 0 ? ", " : null}
          <a
            href={connectorDocsUrl(c.provider)}
            className="text-action underline underline-offset-2"
          >
            {c.name}
          </a>
        </span>
      ))}
    </p>
  );
}

/** A platform with no API to read yet: why, and where to follow it. */
function NoApiPanel({ platform }: { platform: PlatformWithoutApi }) {
  return (
    <div className="flex flex-col gap-2 text-sm text-text-2">
      <p>
        {platform.name} can&apos;t be connected yet. {platform.why}
      </p>
      <p>
        When it opens one, Backcast can read it.{" "}
        <a href={issueUrl(platform.issue)} className="text-action underline underline-offset-2">
          Follow issue #{platform.issue}
        </a>{" "}
        to hear when, or to say what you&apos;d report from it.
      </p>
    </div>
  );
}

/** A platform with no app: how its connector connects instead. */
function NoAppPanel({ row }: { row: AppsRow }) {
  const byLink = linkOnly(row);
  return (
    <ul className="flex flex-col gap-2 text-sm text-text-2">
      {row.connectors.map((c) => {
        const way = c.models[0]?.title ?? "Credentials";
        return (
          <li key={c.provider}>
            {byLink
              ? `${c.name} has no sign-in or API to set up: add a file link in a brand's Connections, under Add a connection, and each file becomes that brand's connection.`
              : `${c.name} has no app to add: it connects with ${way.charAt(0).toLowerCase() + way.slice(1)}, pasted once below or in a brand's Connections. Each one is saved as a login for the whole workspace, and its accounts can be mapped to any brand.`}
          </li>
        );
      })}
      <li>
        <DocsLinks row={row} />
      </li>
    </ul>
  );
}

/** One platform's panel: its apps as rows, and how to add another. */
function PlatformPanel({
  row,
  kind,
  apps,
  slug,
  workspaceId,
  editable,
  serverGoogle,
}: {
  row: AppsRow;
  kind: PlatformAppKind;
  apps: PlatformApp[];
  slug: string;
  workspaceId: string;
  editable: boolean;
  serverGoogle: boolean;
}) {
  const copy = APP_KINDS[kind];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-2">{copy.description}</p>
      {kind === "google" && serverGoogle ? (
        <p className="text-xs text-muted">
          This server&apos;s own Google client is offered too, after these.
        </p>
      ) : null}
      {apps.length ? (
        <ul
          aria-label={`${copy.title} ${copy.noun}s`}
          className="flex flex-col divide-y divide-border border-y border-border"
        >
          {apps.map((app) => (
            <li key={app.id} className="flex flex-col gap-1 py-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 text-sm font-semibold break-words">{app.label}</h3>
                {editable ? (
                  <div className="-my-1 flex shrink-0 gap-1">
                    <EditAppButton slug={slug} app={app} />
                    <RemoveAppButton slug={slug} app={app} />
                  </div>
                ) : null}
              </div>
              <p className="font-mono text-xs break-all text-muted">{app.clientId}</p>
              {app.kind === "shopify" ? (
                <p className="text-xs text-text-2">
                  Privacy webhooks URL:{" "}
                  <code className="font-mono break-all">
                    {shopifyWebhookUrl(workspaceId, app.id)}
                  </code>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <AppHelp kind={kind} />
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 text-xs text-muted">
          Redirect URL to allow: <code className="font-mono break-all">{redirectUri(kind)}</code>
        </p>
        {editable ? <AddAppButton slug={slug} kind={kind} /> : null}
      </div>
      <DocsLinks row={row} />
    </div>
  );
}
