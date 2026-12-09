import { listPlatformApps, type PlatformApp, type PlatformAppKind } from "@backcast/db";
import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import {
  AddAppButton,
  AppsAnnouncer,
  EditAppButton,
  RemoveAppButton,
} from "../../../../../../components/platform-app-dialogs.tsx";
import { redirectUri } from "../../../../../../lib/oauth-server.ts";
import { googleClient } from "../../../../../../lib/oauth.ts";
import { APP_KINDS, canManageApps, KIND_ORDER } from "../../../../../../lib/platform-app-forms.ts";
import { shopifyWebhookUrl } from "../../../../../../lib/shopify-webhooks.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Apps" };

/**
 * The workspace's own platform apps: the Shopify and Meta apps people sign in through, and Google
 * Ads developer tokens. Any number of each, so one app can serve every brand, or each brand its
 * own. Owners and admins add and remove them; secrets are never shown again.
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
      <AppsAnnouncer>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          {KIND_ORDER.map((kind) => (
            <PlatformCard
              key={kind}
              kind={kind}
              apps={apps.filter((a) => a.kind === kind)}
              slug={ctx.workspace.slug}
              workspaceId={workspaceId}
              editable={editable}
            />
          ))}
        </div>
      </AppsAnnouncer>
    </>
  );
}

/** One platform: its apps as rows, and how to add another. */
function PlatformCard({
  kind,
  apps,
  slug,
  workspaceId,
  editable,
}: {
  kind: PlatformAppKind;
  apps: PlatformApp[];
  slug: string;
  workspaceId: string;
  editable: boolean;
}) {
  const copy = APP_KINDS[kind];
  const heading = `${kind}-heading`;
  return (
    <Card className="flex flex-col gap-4">
      <section aria-labelledby={heading} className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2
              id={heading}
              tabIndex={-1}
              className="font-display text-lg font-bold focus:outline-none"
            >
              {copy.title}
            </h2>
            <p className="text-sm text-text-2">{copy.description}</p>
          </div>
          <Badge tone={apps.length ? "success" : "neutral"} className="whitespace-nowrap">
            {apps.length ? `${apps.length} added` : "None yet"}
          </Badge>
        </div>
        {kind === "google" && googleClient() ? (
          <p className="text-xs text-muted">
            This server&apos;s own Google client is offered too, after these.
          </p>
        ) : null}
        {kind === "google-ads" ? (
          <p className="text-xs text-muted">
            Connecting Google Ads takes a Google client and a developer token: any client with any
            token.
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
                {app.clientId ? (
                  <p className="font-mono text-xs break-all text-muted">{app.clientId}</p>
                ) : (
                  <p className="text-xs text-muted">Stored encrypted</p>
                )}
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
          <p className="text-sm text-text-2">{copy.help}</p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {kind !== "google-ads" ? (
            // The redirect URL each app must allow: Google's clients share one.
            <p className="min-w-0 text-xs text-muted">
              Redirect URL to allow:{" "}
              <code className="font-mono break-all">{redirectUri(kind)}</code>
            </p>
          ) : (
            <span />
          )}
          {editable ? <AddAppButton slug={slug} kind={kind} /> : null}
        </div>
      </section>
    </Card>
  );
}
