import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { MakeKeyButton } from "../../../../../../components/api-key-form.tsx";
import { NewBadge, NewMarksProvider } from "../../../../../../components/new-marks.tsx";
import { EmptyState } from "../../../../../../components/empty-state.tsx";
import { canManageApiKeys } from "../../../../../../lib/api-key-forms.ts";
import { formatKeyTime, loadApiKeys, type ApiKeyRow } from "../../../../../../lib/api-keys.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { revokeKey } from "./actions.ts";
import { ButtonForm } from "../../../../../../components/action-forms.tsx";

export const metadata: Metadata = { title: "API keys" };

/**
 * The workspace's query API keys. Owners and admins make and revoke them; members see the list,
 * read-only. "Make a key" opens a dialog; a new key's token is shown once, in that dialog, and
 * never by this page.
 */
export default async function ApiKeysPage({ params }: PageProps<"/w/[slug]/settings/api-keys">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const { keys, brands, role } = await inWorkspace(ctx, async (tx, role) => ({
    ...(await loadApiKeys(tx, ctx.workspace.id)),
    role,
  }));
  const editable = canManageApiKeys(role);

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="API keys" />
      <p className="max-w-[65ch] text-sm text-text-2">
        A key lets a tool such as a dashboard or a script read this workspace&apos;s metrics through
        the query API.{" "}
        <a
          href="https://docs.backcasthq.com/how-to/query-the-api"
          className="text-action underline underline-offset-2"
        >
          How to query the API
        </a>
      </p>
      {editable ? null : (
        <p className="text-sm text-text-2">Only owners and admins can make or revoke keys.</p>
      )}
      <NewMarksProvider>
        <section aria-labelledby="keys-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="keys-heading" className="text-base font-semibold">
              Keys
            </h2>
            {editable ? <MakeKeyButton slug={ctx.workspace.slug} brands={brands} /> : null}
          </div>
          {keys.length === 0 ? (
            <EmptyState title="No keys yet">
              Each key shows here with what it can read, when it was made and when it was last used.
            </EmptyState>
          ) : (
            <ul aria-label="API keys" className="flex flex-col gap-3">
              {keys.map((k) => (
                <li key={k.keyId}>
                  <KeyCard k={k} slug={ctx.workspace.slug} editable={editable} locale={locale} />
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted">Times are in UTC.</p>
        </section>
      </NewMarksProvider>
    </>
  );
}

function KeyCard({
  k,
  slug,
  editable,
  locale,
}: {
  k: ApiKeyRow;
  slug: string;
  editable: boolean;
  locale: string | undefined;
}) {
  const id = `key-${k.keyId}`;
  const facts: [string, string][] = [
    ["Can read", k.scope],
    ["Targets", k.internal ? "Internal too" : "Shared only"],
    ["Made", formatKeyTime(k.createdAt, locale)],
    ["Last used", k.lastUsedAt ? formatKeyTime(k.lastUsedAt, locale) : "Never"],
  ];
  if (k.revokedAt) facts.push(["Revoked", formatKeyTime(k.revokedAt, locale)]);
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={`${id}-name`} tabIndex={-1} className="text-base font-semibold break-words">
            {k.name}
          </h3>
          <p className="font-mono text-xs break-all text-muted">bck_{k.keyId}_…</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          <NewBadge mark={k.keyId} />
          {k.mcp ? <Badge tone="info">MCP</Badge> : null}
          {k.revokedAt ? (
            <Badge tone="neutral">Revoked</Badge>
          ) : k.stopped ? (
            <Badge tone="neutral">Stopped</Badge>
          ) : (
            <Badge tone="success">Active</Badge>
          )}
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
        {facts.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {k.mcp && !k.revokedAt ? (
        <p className="border-t border-sunken pt-3 text-sm text-text-2">
          The MCP key. Make a new one or turn MCP off on the{" "}
          <a
            href={workspacePath(slug, "/settings/mcp")}
            className="text-action underline underline-offset-2"
          >
            MCP tab
          </a>
          .
        </p>
      ) : editable && !k.revokedAt ? (
        <details className="group border-t border-sunken pt-3">
          <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Revoke…</span>
            <span className="hidden group-open:inline">Keep it</span>
          </summary>
          <ButtonForm
            action={revokeKey}
            fields={{ slug, keyId: k.keyId }}
            repeatable
            className="mt-3 flex flex-col items-start gap-3"
            label="Revoke key"
            waiting="Revoking…"
            button={{ variant: "danger", size: "sm", "aria-describedby": `${id}-revoke` }}
          >
            <p id={`${id}-revoke`} className="text-sm text-text-2">
              Revoke “{k.name}”? Anything using it stops working at once. This can&apos;t be undone.
            </p>
          </ButtonForm>
        </details>
      ) : null}
    </Card>
  );
}
