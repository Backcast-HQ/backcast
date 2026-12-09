import { listPlatformApps, type PlatformApp, type PlatformAppKind } from "@backcast/db";
import { Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../components/empty-state.tsx";
import { PlatformAppForm } from "../../../../../../components/platform-app-form.tsx";
import { redirectUri } from "../../../../../../lib/oauth-server.ts";
import { googleClient } from "../../../../../../lib/oauth.ts";
import { APP_KINDS, canManageApps, KIND_ORDER } from "../../../../../../lib/platform-app-forms.ts";
import { shopifyWebhookUrl } from "../../../../../../lib/shopify-webhooks.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { removeApp } from "./actions.ts";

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
        Add your own platform apps so people can connect accounts by signing in instead of pasting
        tokens. Add one app for every brand, or a separate app for each brand: when there&apos;s
        more than one, people pick which to sign in through.{" "}
        <a
          href="https://docs.backcasthq.com/how-to/add-platform-apps"
          className="text-action underline underline-offset-2"
        >
          How to set up each app
        </a>
      </p>
      {googleClient() ? null : (
        <p className="max-w-[65ch] text-xs text-muted">
          Signing in with Google also needs the server&apos;s Google OAuth client, which whoever
          runs Backcast sets up.
        </p>
      )}
      {editable ? null : (
        <p className="text-sm text-text-2">Only owners and admins can add or remove apps.</p>
      )}
      {KIND_ORDER.map((kind) => (
        <KindSection
          key={kind}
          kind={kind}
          apps={apps.filter((a) => a.kind === kind)}
          slug={ctx.workspace.slug}
          workspaceId={workspaceId}
          editable={editable}
        />
      ))}
    </>
  );
}

function KindSection({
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
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <h2 id={heading} className="text-base font-semibold">
        {copy.title}
      </h2>
      {kind !== "google-ads" ? (
        <p className="max-w-[65ch] text-xs text-muted">
          In the app&apos;s settings, allow this redirect URL:{" "}
          <code className="font-mono break-all">
            {redirectUri(kind === "shopify" ? "shopify" : "meta")}
          </code>
        </p>
      ) : null}
      {apps.length === 0 ? (
        <EmptyState title={`No ${copy.noun}s yet`}>{copy.help}</EmptyState>
      ) : (
        <ul aria-label={copy.title} className="flex flex-col gap-3">
          {apps.map((app) => (
            <li key={app.id}>
              <AppCard app={app} slug={slug} workspaceId={workspaceId} editable={editable} />
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <details className="group">
          <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-md border border-border-strong px-3 text-sm font-semibold hover:bg-sunken [&::-webkit-details-marker]:hidden">
            Add a {copy.noun}
          </summary>
          <Card className="mt-3 flex flex-col gap-3">
            <p className="max-w-[65ch] text-sm text-text-2">{copy.help}</p>
            <PlatformAppForm slug={slug} kind={kind} />
          </Card>
        </details>
      ) : null}
    </section>
  );
}

function AppCard({
  app,
  slug,
  workspaceId,
  editable,
}: {
  app: PlatformApp;
  slug: string;
  workspaceId: string;
  editable: boolean;
}) {
  const id = `app-${app.id}`;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="text-base font-semibold break-words">{app.label}</h3>
        {app.clientId ? (
          <p className="font-mono text-xs break-all text-muted">{app.clientId}</p>
        ) : (
          <p className="text-xs text-muted">Developer token, stored encrypted</p>
        )}
      </div>
      {app.kind === "shopify" ? (
        <p className="text-sm text-text-2">
          Compliance webhooks URL, for all three privacy topics:{" "}
          <code className="font-mono text-xs break-all">
            {shopifyWebhookUrl(workspaceId, app.id)}
          </code>
        </p>
      ) : null}
      {editable ? (
        <details className="group border-t border-sunken pt-3">
          <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Remove…</span>
            <span className="hidden group-open:inline">Keep it</span>
          </summary>
          <form action={removeApp} className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="appId" value={app.id} />
            <p id={`${id}-remove`} className="text-sm text-text-2">
              Remove “{app.label}”? Accounts already connected through it keep syncing, but nobody
              can sign in through it again.
              {app.kind === "shopify"
                ? " Its privacy webhooks address stops working, so remove it only once no store in this workspace uses it."
                : ""}
            </p>
            <div>
              <Button type="submit" variant="danger" size="sm" aria-describedby={`${id}-remove`}>
                Remove app
              </Button>
            </div>
          </form>
        </details>
      ) : null}
    </Card>
  );
}
