// Loads a brand's assistant panel (ADR 0024): whether the workspace has set the assistant up, the
// person's own conversations about the brand, and the one they opened. RLS shows a person only
// their own conversations, whoever they are.
import "server-only";
import {
  getAiSettings,
  getBrand,
  getConversation,
  listConversations,
  type AiConversationSummary,
  type AiMessage,
  type BrandSummary,
  type MembershipRole,
} from "@backcast/db";
import { getDb } from "../db.ts";
import { inWorkspace, type WorkspaceContext } from "../workspace.ts";
import { readCheck, type ChatMessage } from "./chat.ts";

export interface AssistantPanel {
  brand: BrandSummary;
  role: MembershipRole;
  /** The model the workspace answers with, or null when it isn't set up. */
  model: string | null;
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
  };
}

/** The panel, or null when the brand isn't in the workspace. */
export async function loadAssistantPanel(
  ctx: WorkspaceContext,
  brandId: string,
  conversationId: string | null,
): Promise<AssistantPanel | null> {
  const found = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const settings = await getAiSettings(tx, ctx.workspace.id);
    return { brand, role, model: settings?.model ?? null };
  });
  if (!found) return null;
  const { workspace, user } = ctx;
  const { conversations, open } = await getDb().tenant.withWorkspaceUser(
    workspace.id,
    user.id,
    async (tx) => ({
      conversations: await listConversations(tx, workspace.id, user.id, brandId),
      open: conversationId
        ? await getConversation(tx, workspace.id, user.id, conversationId)
        : null,
    }),
  );
  return {
    ...found,
    conversations,
    open:
      open && open.brandId === brandId
        ? { id: open.id, title: open.title, messages: open.messages.map(chatMessage) }
        : null,
  };
}
