import { listPlatformApps, type PlatformApp, type PlatformAppKind } from "@backcast/db";
import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { AppsTable } from "../../../../../../components/apps-table.tsx";
import {
  AddAppButton,
  AppHelp,
  EditAppButton,
  RemoveAppButton,
} from "../../../../../../components/platform-app-dialogs.tsx";
import { APP_MODELS, MODEL_KIND_LABELS } from "../../../../../../lib/app-models.ts";
import { appsRows, appsRowStatus, type AppsRow } from "../../../../../../lib/app-rows.ts";
import { redirectUri } from "../../../../../../lib/oauth-server.ts";
import { googleClient } from "../../../../../../lib/oauth.ts";
import { APP_KINDS, canManageApps } from "../../../../../../lib/platform-app-forms.ts";
import { shopifyWebhookUrl } from "../../../../../../lib/shopify-webhooks.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Apps" };

/**
 * The workspace's own platform apps: the Google clients, Meta apps and Shopify apps people sign in
 * through, as a table of platforms that each open to their apps. Any number of each, so one app
 * can serve every brand, or each brand its own. Platforms with no app say so. Owners and
 * admins add and remove them; secrets are never shown again. Google Ads signs in through a Google
 * client: Google retired developer tokens, and 0069 dropped the ones added before.
 */
export default async function AppsPage({ params }: PageProps<"/w/[slug]/settings/apps">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { apps, role } = await inWorkspace(ctx, async (tx, role) => ({
    apps: await listPlatformApps(tx),
    role,
  }));
  const editable = canManageApps(role);
  const workspaceId = ctx.workspace.id;
  const serverGoogle = googleClient() !== null;

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Apps" />
      <p className="max-w-[65ch] text-sm text-text-2">
        Your own platform apps, so people connect accounts by signing in instead of pasting tokens.
        Add one for every brand, or one for each: when there&apos;s more than one, people pick which
        to sign in through.{" "}
        <a
          href="https://docs.backcasthq.com/how-to/add-platform-apps"
          className="text-action underline underline-offset-2"
        >
          How to set up each app
        </a>
      </p>
      {editable ? null : (
        <p className="text-sm text-text-2">Only owners and admins can add or change apps.</p>
      )}
      <AppsTable
        rows={appsRows().map((row) => {
          const ofKind = row.app ? apps.filter((a) => a.kind === row.app) : [];
          return {
            id: row.id,
            name: row.name,
            detail: `For ${row.connectors.map((c) => c.name).join(", ")}`,
            status: appsRowStatus(row, ofKind.length, serverGoogle),
            panel: row.app ? (
              <PlatformPanel
                kind={row.app}
                apps={ofKind}
                slug={ctx.workspace.slug}
                workspaceId={workspaceId}
                editable={editable}
                serverGoogle={serverGoogle}
              />
            ) : (
              <NoAppPanel row={row} />
            ),
          };
        })}
      />
      <WaysIn />
    </>
  );
}

/** Every connector, with the ways it can connect, the recommended one first. */
function WaysIn() {
  return (
    <section aria-labelledby="ways-in-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id="ways-in-heading" className="font-display text-lg font-bold">
          How each connector connects
        </h2>
        <p className="max-w-[65ch] text-sm text-text-2">
          The recommended way comes first. Connectors without an app here connect with a key or a
          link pasted on the brand&apos;s connection form.
        </p>
      </div>
      <ul aria-label="Connectors" className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {APP_MODELS.map((c) => (
          <li key={c.provider}>
            <Card className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold">{c.name}</h3>
              <ol aria-label={`Ways to connect ${c.name}`} className="flex flex-col gap-3">
                {c.models.map((m, i) => (
                  <li key={m.title} className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{m.title}</span>
                      {i === 0 && c.models.length > 1 ? (
                        <Badge tone="info">Recommended</Badge>
                      ) : null}
                      <Badge>{MODEL_KIND_LABELS[m.kind]}</Badge>
                    </div>
                    <p className="text-sm text-text-2">{m.guidance}</p>
                  </li>
                ))}
              </ol>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A platform with no app: how its connector connects instead. */
function NoAppPanel({ row }: { row: AppsRow }) {
  return (
    <ul className="flex flex-col gap-2 text-sm text-text-2">
      {row.connectors.map((c) => {
        const way = c.models[0]?.title ?? "Credentials";
        return (
          <li key={c.provider}>
            No app needed: {c.name} connects with {way.charAt(0).toLowerCase() + way.slice(1)},
            pasted on a brand&apos;s connection form.
          </li>
        );
      })}
    </ul>
  );
}

/** One platform's panel: its apps as rows, and how to add another. */
function PlatformPanel({
  kind,
  apps,
  slug,
  workspaceId,
  editable,
  serverGoogle,
}: {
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
    </div>
  );
}
