// A person's conversations with the assistant, and the workspace's usage (ADR 0024). The
// conversation helpers run in a transaction from `withWorkspaceUser`: RLS shows a person only their
// own, whatever the filter here. The usage helpers need only the workspace.
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, sql, sum } from "drizzle-orm";
import { aiConversations, aiMessages, aiUsage, type StoredToolCall } from "./schema/ai.ts";
import type { ScopedTx } from "./tenant.ts";

export interface AiConversationSummary {
  id: string;
  brandId: string;
  title: string;
  updatedAt: Date;
}

export interface AiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: StoredToolCall[];
  /** The number check's outcome on an answer. */
  checked: Record<string, unknown> | null;
  model: string | null;
  createdAt: Date;
}

/** At most this many characters of the first question make a conversation's title. */
const TITLE_LENGTH = 80;

/** A title from the first question: its first line, cut at a word. */
export function conversationTitle(question: string): string {
  const line = question.trim().split(/\r?\n/)[0] ?? "";
  if (line.length <= TITLE_LENGTH) return line || "New conversation";
  const cut = line.slice(0, TITLE_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Starts a conversation for `userId` on a brand. */
export async function createConversation(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  brandId: string,
  title: string,
): Promise<string> {
  const id = randomUUID();
  await tx.insert(aiConversations).values({ workspaceId, id, userId, brandId, title });
  return id;
}

/** The person's conversations on a brand, latest first. */
export async function listConversations(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  brandId: string,
  limit = 50,
): Promise<AiConversationSummary[]> {
  return tx
    .select({
      id: aiConversations.id,
      brandId: aiConversations.brandId,
      title: aiConversations.title,
      updatedAt: aiConversations.updatedAt,
    })
    .from(aiConversations)
    .where(
      and(
        eq(aiConversations.workspaceId, workspaceId),
        eq(aiConversations.userId, userId),
        eq(aiConversations.brandId, brandId),
      ),
    )
    .orderBy(desc(aiConversations.updatedAt))
    .limit(limit);
}

/** One of the person's conversations with its messages, oldest first; null if it isn't theirs. */
export async function getConversation(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  conversationId: string,
): Promise<(AiConversationSummary & { messages: AiMessage[] }) | null> {
  const [conversation] = await tx
    .select({
      id: aiConversations.id,
      brandId: aiConversations.brandId,
      title: aiConversations.title,
      updatedAt: aiConversations.updatedAt,
    })
    .from(aiConversations)
    .where(
      and(
        eq(aiConversations.workspaceId, workspaceId),
        eq(aiConversations.userId, userId),
        eq(aiConversations.id, conversationId),
      ),
    );
  if (!conversation) return null;
  const messages = await tx
    .select({
      id: aiMessages.id,
      role: aiMessages.role,
      content: aiMessages.content,
      toolCalls: aiMessages.toolCalls,
      checked: aiMessages.checked,
      model: aiMessages.model,
      createdAt: aiMessages.createdAt,
    })
    .from(aiMessages)
    .where(
      and(eq(aiMessages.workspaceId, workspaceId), eq(aiMessages.conversationId, conversationId)),
    )
    .orderBy(asc(aiMessages.createdAt));
  return { ...conversation, messages };
}

export interface NewAiMessage {
  role: "user" | "assistant";
  content: string;
  toolCalls?: StoredToolCall[];
  checked?: Record<string, unknown> | null;
  model?: string | null;
}

/**
 * Adds a turn's messages to a conversation, in order, and moves it to the top of the person's
 * list. Each later message is stamped a moment after the one before, so they keep their order.
 */
export async function appendMessages(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  conversationId: string,
  messages: readonly NewAiMessage[],
): Promise<void> {
  if (messages.length === 0) return;
  await tx.insert(aiMessages).values(
    messages.map((m, i) => ({
      workspaceId,
      id: randomUUID(),
      conversationId,
      userId,
      role: m.role,
      content: m.content,
      toolCalls: m.toolCalls ?? [],
      checked: m.checked ?? null,
      model: m.model ?? null,
      createdAt: sql`now() + ${`${i} milliseconds`}::interval`,
    })),
  );
  await tx
    .update(aiConversations)
    .set({ updatedAt: sql`now()` })
    .where(
      and(
        eq(aiConversations.workspaceId, workspaceId),
        eq(aiConversations.id, conversationId),
        eq(aiConversations.userId, userId),
      ),
    );
}

/** Deletes one of the person's conversations, with its messages. False if it isn't theirs. */
export async function deleteConversation(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  conversationId: string,
): Promise<boolean> {
  const gone = await tx
    .delete(aiConversations)
    .where(
      and(
        eq(aiConversations.workspaceId, workspaceId),
        eq(aiConversations.userId, userId),
        eq(aiConversations.id, conversationId),
      ),
    )
    .returning({ id: aiConversations.id });
  return gone.length > 0;
}

export interface AiUsageRow {
  userId: string;
  brandId: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  tools: string[];
  numbersChecked: number;
  numbersFlagged: number;
  outcome: "answered" | "failed" | "stopped";
}

/** Records one answer's usage: never its text. */
export async function recordAiUsage(
  tx: ScopedTx,
  workspaceId: string,
  row: AiUsageRow,
): Promise<void> {
  await tx.insert(aiUsage).values({ workspaceId, id: randomUUID(), ...row });
}

/** Tokens the workspace's answers have used since `since`, input and output together. */
export async function aiTokensSince(
  tx: ScopedTx,
  workspaceId: string,
  since: Date,
): Promise<number> {
  const [row] = await tx
    .select({ total: sum(sql`${aiUsage.inputTokens} + ${aiUsage.outputTokens}`) })
    .from(aiUsage)
    .where(and(eq(aiUsage.workspaceId, workspaceId), gte(aiUsage.createdAt, since)));
  return Number(row?.total ?? 0);
}

/** How many answers a person has asked for since `since`, for the rate limit. */
export async function aiAsksSince(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  since: Date,
): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.workspaceId, workspaceId),
        eq(aiUsage.userId, userId),
        gte(aiUsage.createdAt, since),
      ),
    );
  return row?.n ?? 0;
}
