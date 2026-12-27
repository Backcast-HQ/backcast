import { aiEgressPolicy } from "@backcast/ai";
import { getAiSettings } from "@backcast/db";
import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import {
  AiSettingsButton,
  RemoveAiButton,
} from "../../../../../../components/ai-settings-dialogs.tsx";
import { canManageAi, providerLabel } from "../../../../../../lib/ai-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "AI" };

/**
 * The workspace's AI provider (ADR 0024): which provider and model answer the assistant, with the
 * workspace's own key. Owners and admins set it up, change it and test it; members see whether
 * it's set up. The key is never shown again, not even in part.
 */
export default async function AiSettingsPage({ params }: PageProps<"/w/[slug]/settings/ai">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const { settings, role } = await inWorkspace(ctx, async (tx, role) => ({
    settings: await getAiSettings(tx, ctx.workspace.id),
    role,
  }));
  const editable = canManageAi(role);
  const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="AI" />
      <p className="max-w-[65ch] text-sm text-text-2">
        The assistant answers questions about a brand&apos;s numbers with your own model and key:
        any of the providers below, or a model you run yourself through Ollama or LM Studio. Your
        provider bills you for what it uses.{" "}
        <a
          href="https://docs.backcasthq.com/how-to/set-up-ai"
          className="text-action underline underline-offset-2"
        >
          How to set it up
        </a>
      </p>
      <Card className="flex max-w-2xl flex-col gap-4">
        <section aria-labelledby="ai-heading" className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2
                id="ai-heading"
                tabIndex={-1}
                className="font-display text-lg font-bold focus:outline-none"
              >
                Provider
              </h2>
              <p className="text-sm text-text-2">
                {settings
                  ? "Answers come from this model."
                  : "Not set up yet: the assistant needs a provider and model."}
              </p>
            </div>
            <Badge tone={settings ? "success" : "neutral"} className="whitespace-nowrap">
              {settings ? "Set up" : "Not set up"}
            </Badge>
          </div>
          {settings ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y border-border py-3 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted">Provider</dt>
              <dd className="-mt-2 sm:mt-0">{providerLabel(settings.provider)}</dd>
              <dt className="text-muted">Model</dt>
              <dd className="-mt-2 font-mono text-[13px] break-all sm:mt-0">{settings.model}</dd>
              {editable && settings.baseUrl ? (
                <>
                  <dt className="text-muted">Base URL</dt>
                  <dd className="-mt-2 font-mono text-[13px] break-all sm:mt-0">
                    {settings.baseUrl}
                  </dd>
                </>
              ) : null}
              {editable ? (
                <>
                  <dt className="text-muted">API key</dt>
                  <dd className="-mt-2 sm:mt-0">{settings.hasKey ? "Saved, encrypted" : "None"}</dd>
                  <dt className="text-muted">Monthly limit</dt>
                  <dd className="-mt-2 sm:mt-0">
                    {settings.monthlyTokenLimit
                      ? `${settings.monthlyTokenLimit.toLocaleString("en-US")} tokens`
                      : "None"}
                  </dd>
                  <dt className="text-muted">Last changed</dt>
                  <dd className="-mt-2 sm:mt-0">{dateTime.format(settings.updatedAt)}</dd>
                </>
              ) : null}
            </dl>
          ) : null}
          {editable ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-xs text-muted">
                {aiEgressPolicy().opened
                  ? "This server reaches public addresses, and only the addresses on its own network that its operator allows."
                  : "This server only reaches public addresses. For a model on its own network, its operator adds the address to BACKCAST_AI_EGRESS_ALLOW."}
              </p>
              <div className="flex gap-2">
                {settings ? <RemoveAiButton slug={ctx.workspace.slug} /> : null}
                <AiSettingsButton
                  slug={ctx.workspace.slug}
                  saved={
                    settings
                      ? {
                          provider: settings.provider,
                          model: settings.model,
                          baseUrl: settings.baseUrl,
                          hasKey: settings.hasKey,
                          monthlyTokenLimit: settings.monthlyTokenLimit,
                        }
                      : null
                  }
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-text-2">Only owners and admins can set up or change AI.</p>
          )}
        </section>
      </Card>
    </>
  );
}
