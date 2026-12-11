import { Button, cn } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { AssistantChat } from "../../../../../../../components/assistant-chat.tsx";
import { DeleteConversation } from "../../../../../../../components/assistant-delete.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { canManageAi } from "../../../../../../../lib/ai-forms.ts";
import { loadAssistantPanel } from "../../../../../../../lib/assistant/panel.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { deleteConversationAction } from "./actions.ts";

export const metadata: Metadata = { title: "Assistant" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A brand's assistant (ADR 0024): the person's own conversations about the brand, private to them,
 * and a chat that answers from the brand's data with the workspace's model. `?c=` opens one.
 */
export default async function AssistantPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/assistant">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const c = (await searchParams).c;
  const conversationId = typeof c === "string" && UUID.test(c) ? c : null;
  const ctx = await requireWorkspace(slug);
  const panel = await loadAssistantPanel(ctx, brandId, conversationId);
  if (!panel) notFound();
  const { brand, role, model, conversations, open } = panel;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/assistant`);

  return (
    <>
      <PageHeader
        eyebrow={brand.name}
        title="Assistant"
        actions={
          open ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={base}>New conversation</Link>
            </Button>
          ) : null
        }
      />
      {model === null ? (
        <EmptyState
          title="The assistant isn't set up"
          action={
            canManageAi(role) ? (
              <Button asChild>
                <Link href={workspacePath(ctx.workspace.slug, "/settings/ai")}>Set it up</Link>
              </Button>
            ) : null
          }
        >
          {canManageAi(role)
            ? "Pick a provider and model with your workspace's own key, or a model you run yourself."
            : "An owner or admin of this workspace can set it up with the workspace's own model."}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
          <nav aria-label="Your conversations" className="order-2 lg:order-1">
            <details className="group rounded-lg border border-border lg:border-none" open>
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold lg:hidden">
                Your conversations ({conversations.length})
              </summary>
              <h2 className="sr-only lg:not-sr-only lg:mb-2 lg:text-sm lg:font-semibold">
                Your conversations
              </h2>
              {conversations.length === 0 ? (
                <p className="px-3 pb-3 text-sm text-muted lg:px-0">
                  None yet. Only you see yours.
                </p>
              ) : (
                <ul className="flex flex-col pb-2 lg:pb-0">
                  {conversations.map((conv) => (
                    <li key={conv.id}>
                      <Link
                        href={`${base}?c=${conv.id}`}
                        aria-current={conv.id === open?.id ? "page" : undefined}
                        className={cn(
                          "block truncate rounded-md px-3 py-2.5 text-sm hover:bg-ghost-hover",
                          conv.id === open?.id ? "bg-sunken font-semibold" : "text-text-2",
                        )}
                      >
                        {conv.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </nav>
          <section aria-label="Chat" className="order-1 flex flex-col gap-3 lg:order-2">
            {open ? (
              <div className="flex items-center justify-between gap-3">
                <h2 className="min-w-0 truncate text-base font-semibold">{open.title}</h2>
                <DeleteConversation
                  action={deleteConversationAction}
                  slug={ctx.workspace.slug}
                  brandId={brand.id}
                  conversationId={open.id}
                  title={open.title}
                  after={base}
                />
              </div>
            ) : null}
            <AssistantChat
              key={open?.id ?? "new"}
              slug={ctx.workspace.slug}
              brandId={brand.id}
              brandName={brand.name}
              conversationId={open?.id ?? null}
              messages={open?.messages ?? []}
              pageUrl={base}
            />
            <p className="text-xs text-muted">
              Answers are drafts written by AI with {model}. Check a marked number before you pass
              it on. Your conversations are private to you.
            </p>
          </section>
        </div>
      )}
    </>
  );
}
