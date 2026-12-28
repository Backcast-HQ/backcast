import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { McpKeyButton } from "../../../../../../components/mcp-settings.tsx";
import { canManageApiKeys } from "../../../../../../lib/api-key-forms.ts";
import { formatKeyTime, loadMcp, type ApiKeyRow } from "../../../../../../lib/api-keys.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { MCP_DOCS, mcpServerUrl } from "../../../../../../lib/mcp-setup.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { turnOffMcpAction } from "./actions.ts";
import { ButtonForm } from "../../../../../../components/action-forms.tsx";

export const metadata: Metadata = { title: "MCP" };

/**
 * The workspace's MCP switch. Owners and admins turn it on, which makes the MCP key (shown once,
 * in the dialog, with each client's setup), make a new key, and turn it off, which revokes the key
 * and turns every key away at /mcp. Members see the state, read-only.
 */
export default async function McpPage({ params }: PageProps<"/w/[slug]/settings/mcp">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const { enabled, key, brands, role } = await inWorkspace(ctx, async (tx, role) => ({
    ...(await loadMcp(tx, ctx.workspace.id)),
    role,
  }));
  const editable = canManageApiKeys(role);
  const serverUrl = mcpServerUrl() ?? "https://<your-host>/mcp";
  const ws = ctx.workspace.slug;

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="MCP" />
      <p className="max-w-[65ch] text-sm text-text-2">
        MCP lets an AI assistant, such as Claude or Cursor, read this workspace&apos;s numbers and
        targets to answer questions like &ldquo;how is this brand pacing this month?&rdquo; It
        reads: nothing an assistant does through it changes your workspace. A key made with{" "}
        <strong className="font-semibold">Can draft</strong> also lets it draft custom metrics,
        which change nothing until the person who made the key accepts them. It needs a key, which
        turning it on makes.{" "}
        <a href={MCP_DOCS} className="text-action underline underline-offset-2">
          How to connect MCP clients
        </a>
      </p>
      {editable ? null : (
        <p className="text-sm text-text-2">Only owners and admins can turn MCP on or off.</p>
      )}
      <Card className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h2 id="mcp-heading" tabIndex={-1} className="text-base font-semibold">
            MCP server
          </h2>
          {enabled ? <Badge tone="success">On</Badge> : <Badge tone="neutral">Off</Badge>}
        </div>
        {!enabled ? (
          <p className="text-sm text-text-2">
            Off. The server at <code className="font-mono text-[13px]">/mcp</code> turns away every
            key of this workspace.
          </p>
        ) : (
          <>
            <Facts serverUrl={serverUrl} mcpKey={key} locale={locale} />
            {key ? null : (
              <p className="text-sm text-text-2">
                It has no MCP key: it was on before this setting existed, so any of this
                workspace&apos;s API keys works with it. Make an MCP key to see when it&apos;s used
                and replace it from here.
              </p>
            )}
          </>
        )}
        {/* Always in this place: its dialog stays open, showing the key, as the card turns on. */}
        {editable ? (
          <div>
            <McpKeyButton
              slug={ws}
              brands={brands}
              serverUrl={serverUrl}
              mode={!enabled ? "turn-on" : key ? "regenerate" : "make-key"}
            />
          </div>
        ) : null}
        {editable && enabled ? <TurnOff slug={ws} /> : null}
      </Card>
      <p className="text-xs text-muted">Times are in UTC.</p>
    </>
  );
}

function Facts({
  serverUrl,
  mcpKey,
  locale,
}: {
  serverUrl: string;
  mcpKey: ApiKeyRow | null;
  locale: string | undefined;
}) {
  const facts: [string, string][] = [["Server URL", serverUrl]];
  if (mcpKey) {
    facts.push(
      ["Key", `bck_${mcpKey.keyId}_…`],
      ["Can read", mcpKey.scope],
      ["Targets", mcpKey.internal ? "Internal too" : "Shared only"],
      ["Drafts", mcpKey.canDraft ? "Can draft custom metrics" : "Reads only"],
      ["Made", formatKeyTime(mcpKey.createdAt, locale)],
      ["Last used", mcpKey.lastUsedAt ? formatKeyTime(mcpKey.lastUsedAt, locale) : "Never"],
    );
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {facts.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted">{term}</dt>
          <dd
            className={
              term === "Server URL" || term === "Key"
                ? "min-w-0 font-mono text-[13px] break-all"
                : "min-w-0 break-words"
            }
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Turning off confirms in place first (a <details>, so it works without JavaScript). */
function TurnOff({ slug }: { slug: string }) {
  return (
    <details className="group border-t border-sunken pt-3">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">Turn off…</span>
        <span className="hidden group-open:inline">Keep it on</span>
      </summary>
      <ButtonForm
        action={turnOffMcpAction}
        fields={{ slug }}
        repeatable
        className="mt-3 flex flex-col items-start gap-3"
        label="Turn off MCP"
        waiting="Turning off…"
        button={{ variant: "danger", size: "sm", "aria-describedby": "mcp-turn-off" }}
      >
        <p id="mcp-turn-off" className="text-sm text-text-2">
          Turn MCP off? Every assistant using it stops at once, whatever key it has, and the MCP key
          is revoked. API keys keep working with the query API.
        </p>
      </ButtonForm>
    </details>
  );
}
