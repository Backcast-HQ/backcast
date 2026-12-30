import {
  connectionCountsByProvider,
  listHiddenConnectors,
  listLogins,
  listPlatformApps,
  type PlatformApp,
  type PlatformAppKind,
  type SavedLogin,
} from "@backcast/db";
import { Alert, Badge, Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { AppsTable } from "../../../../../../components/apps-table.tsx";
import { AppNeedsNote } from "../../../../../../components/app-needs.tsx";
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
  needingApp,
  pasteLoginProviders,
  type AppsRow,
} from "../../../../../../lib/app-rows.ts";
import { providerSetup } from "../../../../../../lib/connectors.ts";
import { redirectUri } from "../../../../../../lib/oauth-server.ts";
import { Picker } from "../../../../../../components/oauth-sign-in.tsx";
import { GOOGLE_PRODUCTS, googleClient } from "../../../../../../lib/oauth.ts";
import { OAUTH_OUTCOMES, skippedProduct } from "../../../../../../lib/oauth-copy.ts";
import { ownValue } from "../../../../../../lib/own-value.ts";
import { canSignIn, signInChoices, type SignInChoice } from "../../../../../../lib/sign-in-apps.ts";
import { APP_KINDS, canManageApps } from "../../../../../../lib/platform-app-forms.ts";
import { shopifyWebhookUrl } from "../../../../../../lib/shopify-webhooks.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Integrations" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Said when YouTube is among the products: its grant is one channel's. */
const YOUTUBE_NOTE =
  "YouTube signs in as one channel. If yours belongs to a Brand Account, Google asks you to pick it, and the other products would read as that Brand Account too: sign in to YouTube on its own instead.";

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
  searchParams,
}: PageProps<"/w/[slug]/settings/integrations">) {
  const { slug } = await params;
  const query = await searchParams;
  const ctx = await requireWorkspace(slug);
  // One query at a time: they share the transaction's connection.
  const { apps, hidden, counts, logins, role, google } = await inWorkspace(
    ctx,
    async (tx, role) => ({
      apps: await listPlatformApps(tx),
      hidden: new Set(await listHiddenConnectors(tx)),
      counts: await connectionCountsByProvider(tx),
      logins: await listLogins(tx),
      role,
      // The Google clients to sign in through, for the one Google sign-in.
      google: await signInChoices(tx, "ga4"),
    }),
  );
  const editable = canManageApps(role);
  const workspaceId = ctx.workspace.id;
  const serverGoogle = googleClient() !== null;
  const signedIn = googleSignInResult(query, logins);
  const needing = needingApp(logins);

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
      {signedIn.map((m) => (
        <Alert key={m.key} tone={m.tone} role="status" className="max-w-[65ch]">
          {m.message}
        </Alert>
      ))}
      <AppsTable
        rows={appsRows().map((row) => {
          const ofKind = row.app ? apps.filter((a) => a.kind === row.app) : [];
          return {
            id: row.id,
            name: row.name,
            tile: row.tile,
            detail: appsRowDetail(row, hidden, needing),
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
                    needing={needing}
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
                    hidden={hidden}
                    googleChoices={canSignIn(google) ? google.apps : []}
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
  hidden,
  googleChoices,
}: {
  row: AppsRow;
  logins: readonly SavedLogin[];
  slug: string;
  editable: boolean;
  /** Whether people can sign in to the row's platform here: it has an app set up. */
  signIn: boolean;
  /** The connectors hidden from "Add a connection". */
  hidden: ReadonlySet<string>;
  /** The Google clients to sign in through. */
  googleChoices: readonly SignInChoice[];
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
          {row.app === "google" && signIn && editable
            ? null
            : addable.length > 0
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
      {editable && row.app === "google" && signIn ? (
        <GoogleSignIn
          slug={slug}
          products={connectors.filter((c) => !hidden.has(c.provider))}
          all={connectors}
          choices={googleChoices}
        />
      ) : editable ? (
        addable.map((c) => (
          <Button key={c.provider} asChild variant="secondary" className="self-start">
            <Link
              href={workspacePath(slug, `/settings/integrations/logins/new?provider=${c.provider}`)}
            >
              Add {/^[AEIOU]/.test(c.name) ? "an" : "a"} {c.name} login
            </Link>
          </Button>
        ))
      ) : null}
    </section>
  );
}

/**
 * One Google sign-in for every Google product shown when adding a connection (the switches below):
 * one consent screen asking for all their scopes, then a login per product Google granted, whose
 * accounts are mapped to brands from here. Signing in to one product alone stays a link away, for
 * a YouTube channel on a Brand Account, or a product that's switched off.
 */
function GoogleSignIn({
  slug,
  products,
  all,
  choices,
}: {
  slug: string;
  products: readonly { provider: string; name: string }[];
  all: readonly { provider: string; name: string }[];
  choices: readonly SignInChoice[];
}) {
  const names = products.map((p) => p.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  const one = (
    <span className="text-xs text-muted">
      Or sign in to one product only:{" "}
      {all.map((c, i) => (
        <span key={c.provider}>
          {i > 0 ? ", " : null}
          <Link
            href={workspacePath(slug, `/settings/integrations/logins/new?provider=${c.provider}`)}
            className="text-action underline underline-offset-2"
            aria-label={`Sign in to ${c.name} only`}
          >
            {c.name}
          </Link>
        </span>
      ))}
    </span>
  );
  if (products.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-text-2">
          Every Google product is switched off below. Switch on the ones to sign in for.
        </p>
        {one}
      </div>
    );
  }
  return (
    <form method="get" action="/api/connect/start/google" className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} />
      {products.map((p) => (
        <input key={p.provider} type="hidden" name="product" value={p.provider} />
      ))}
      <p className="text-sm text-text-2">
        Sign in with Google once for {list}: the products switched on below. Each gets a login whose
        accounts you then map to brands.
      </p>
      <Picker
        id="google-sign-in-app"
        name="app"
        label="Google client"
        help="The OAuth client to sign in through."
        choices={choices}
      />
      <Button type="submit" className="self-start">
        Sign in with Google
      </Button>
      <p className="text-xs text-muted">
        Backcast only reads data.
        {products.some((p) => p.provider === "youtube") ? ` ${YOUTUBE_NOTE}` : ""}
      </p>
      {one}
    </form>
  );
}

/**
 * What the Google sign-in from here said when it came back (the callback's `login`, `skip` and
 * `oauth` parameters): the logins added, the products skipped and why, or why nothing was. Fixed
 * words, and only logins this workspace has, so nothing in the link can say anything else.
 */
function googleSignInResult(
  query: Record<string, string | string[] | undefined>,
  logins: readonly SavedLogin[],
): { key: string; tone: "info" | "warning"; message: string }[] {
  const ids = new Set([query.login ?? []].flat().filter((id) => UUID.test(id)));
  const added = logins.filter((l) => ids.has(l.id) && GOOGLE_PRODUCTS.includes(l.provider));
  const out: { key: string; tone: "info" | "warning"; message: string }[] = [];
  if (added.length > 0) {
    const names = [...new Set(added.map((l) => providerSetup(l.provider)?.name ?? l.provider))];
    const list =
      names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    out.push({
      key: "added",
      tone: "info",
      message: `Signed in with Google. Added ${added.length === 1 ? "a login" : "logins"} for ${list}: map ${added.length === 1 ? "its" : "each one's"} accounts to brands under Google, below.`,
    });
  }
  for (const skip of [query.skip ?? []].flat().slice(0, GOOGLE_PRODUCTS.length)) {
    const [product = "", reason = ""] = skip.split(":");
    if (!GOOGLE_PRODUCTS.includes(product) || !reason) continue;
    const name = providerSetup(product)?.name ?? product;
    out.push({ key: `skip-${product}`, tone: "warning", message: skippedProduct(name, reason) });
  }
  const outcome = ownValue(OAUTH_OUTCOMES, query.oauth);
  if (outcome) out.push({ key: "oauth", tone: "warning", message: outcome });
  return out;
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
            {byLink && c.provider === "http"
              ? `${c.name} has no app to set up: build a request in a brand's Connections, under Add a connection, and each request becomes that brand's connection.`
              : byLink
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
  needing,
}: {
  row: AppsRow;
  kind: PlatformAppKind;
  apps: PlatformApp[];
  slug: string;
  workspaceId: string;
  editable: boolean;
  serverGoogle: boolean;
  /** The connectors whose app needs a product no working login shows one has yet. */
  needing: ReadonlySet<string>;
}) {
  const copy = APP_KINDS[kind];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-2">{copy.description}</p>
      {row.connectors
        .filter((c) => needing.has(c.provider))
        .map((c) => (
          <AppNeedsNote key={c.provider} provider={c.provider} />
        ))}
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
        <div className="flex min-w-0 flex-col gap-1">
          <p className="min-w-0 text-xs text-muted">
            Redirect URL to allow: <code className="font-mono break-all">{redirectUri(kind)}</code>
          </p>
          {kind === "tiktok" ? (
            // The account holder's sign-in for organic TikTok has its own (ADR 0050).
            <p className="min-w-0 text-xs text-muted">
              Account holder redirect URL to allow, for TikTok:{" "}
              <code className="font-mono break-all">{redirectUri("tiktok-account")}</code>
            </p>
          ) : null}
        </div>
        {editable ? <AddAppButton slug={slug} kind={kind} /> : null}
      </div>
      <DocsLinks row={row} />
    </div>
  );
}
