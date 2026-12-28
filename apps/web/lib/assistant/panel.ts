// Loads a brand's assistant launcher (ADR 0024): whether the workspace has set the assistant up,
// then, when it opens, the person's own conversations about the brand and the one they opened.
// RLS shows a person only their own conversations, whoever they are.
import "server-only";
import {
  getAiSettings,
  getBrand,
  getConversation,
  listConversations,
  withMember,
  type Connection,
  type AiConversationSummary,
  type AiMessage,
  type BrandSummary,
  type MembershipRole,
} from "@backcast/db";
import { isClient } from "../clients.ts";
import { cache } from "react";
import { inWorkspace, requireWorkspace, type WorkspaceContext } from "../workspace.ts";
import { readCheck, readDrafts, type ChatMessage } from "./chat.ts";

/** What the launcher needs before it opens: the brand, and whether the assistant is set up. */
export interface AssistantLauncher {
  brand: BrandSummary;
  role: MembershipRole;
  /** The model the workspace answers with, or null when it isn't set up. */
  model: string | null;
}

/** The person's own conversations about the brand, and the one they opened. */
export interface AssistantConversations {
  conversations: AiConversationSummary[];
  /** The conversation opened, or null for a new one. */
  open: { id: string; title: string; messages: ChatMessage[] } | null;
}

/** A saved message as the panel shows it. */
export function chatMessage(m: AiMessage): ChatMessage {
  const answered = m.role === "assistant" && m.checked?.outcome === "answered";
  return {
    id: m.id,
    role: m.role,
    text: m.content,
    byModel: answered,
    model: answered ? m.model : null,
    toolCalls: m.toolCalls.map((c) => ({ tool: c.tool, input: c.input })),
    check: m.role === "assistant" ? readCheck(m.checked) : null,
    ...(m.role === "assistant" && readDrafts(m.checked).length > 0
      ? { drafts: readDrafts(m.checked) }
      : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `loadAssistantLauncher` for an address, once per request: the tab's title and the layout share it. */
export const launcherFor = cache(async (slug: string, brandId: string) =>
  UUID.test(brandId) ? loadAssistantLauncher(await requireWorkspace(slug), brandId) : null,
);

/**
 * The launcher, or null when the brand isn't in the workspace. For a client (ADR 0060) it has the
 * brand, for its theme, and nothing to launch: asking writes, and spends the team's allowance.
 */
export async function loadAssistantLauncher(
  ctx: WorkspaceContext,
  brandId: string,
): Promise<AssistantLauncher | null> {
  return inWorkspace(
    ctx,
    async (tx, role) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      const settings = isClient(role) ? null : await getAiSettings(tx, ctx.workspace.id);
      return { brand, role, model: settings?.model ?? null };
    },
    { clients: "read" },
  );
}

/**
 * The person's conversations about a brand, and the one asked for when it's theirs and on that
 * brand. RLS shows them nobody else's, whoever they are; the brand check comes first, as a member.
 */
export async function loadConversations(
  db: Connection,
  workspaceId: string,
  userId: string,
  brandId: string,
  conversationId: string | null,
): Promise<AssistantConversations | null> {
  const brand = await withMember(db.tenant, userId, workspaceId, (tx) => getBrand(tx, brandId));
  if (!brand) return null;
  const { conversations, open } = await db.tenant.withWorkspaceUser(
    workspaceId,
    userId,
    async (tx) => ({
      conversations: await listConversations(tx, workspaceId, userId, brandId),
      open: conversationId ? await getConversation(tx, workspaceId, userId, conversationId) : null,
    }),
  );
  return {
    conversations,
    open:
      open && open.brandId === brandId
        ? { id: open.id, title: open.title, messages: open.messages.map(chatMessage) }
        : null,
  };
}
