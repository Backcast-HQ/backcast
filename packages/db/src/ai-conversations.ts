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

/** One answer's usage: never its text. */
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

export interface AiLimits {
  /** At most this many answers per person, or per plugin (ADR 0059), in `windowMs`. */
  perPerson: number;
  windowMs: number;
  /** The workspace's tokens this month (UTC), or null for no limit. */
  monthlyTokens: number | null;
}

/**
 * Checks a person's rate, or a plugin's, and the workspace's monthly tokens, and if both allow it, writes the
 * answer's usage row before the model runs, as `stopped` with no tokens. Concurrent asks by the
 * same person wait on each other here, so each counts the ones before it. Returns the row's id to
 * fill in with finishAiUsage, or why not. The windows run on the database's clock, as the rows do.
 */
export async function reserveAiUsage(
  tx: ScopedTx,
  workspaceId: string,
  row: Pick<AiUsageRow, "brandId" | "provider" | "model"> &
    ({ userId: string } | { plugin: string }),
  limits: AiLimits,
): Promise<{ ok: true; id: string } | { ok: false; reason: "rate_limited" | "over_limit" }> {
  // One lock for the workspace: it serializes the monthly count across people, and the rate.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('ai_usage'), hashtext(${workspaceId}))`,
  );
  const [asked] = await tx
    .select({ n: count() })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.workspaceId, workspaceId),
        "plugin" in row ? eq(aiUsage.plugin, row.plugin) : eq(aiUsage.userId, row.userId),
        gte(aiUsage.createdAt, sql`now() - make_interval(secs => ${limits.windowMs / 1000})`),
      ),
    );
  if ((asked?.n ?? 0) >= limits.perPerson) return { ok: false, reason: "rate_limited" };
  if (limits.monthlyTokens !== null) {
    if ((await aiTokensThisMonth(tx, workspaceId)) >= limits.monthlyTokens) {
      return { ok: false, reason: "over_limit" };
    }
  }
  const id = randomUUID();
  await tx.insert(aiUsage).values({ workspaceId, id, ...row, outcome: "stopped" });
  return { ok: true, id };
}

/** Fills in a reserved usage row with what the answer used and how it ended. */
export async function finishAiUsage(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
  used: Pick<
    AiUsageRow,
    "inputTokens" | "outputTokens" | "tools" | "numbersChecked" | "numbersFlagged" | "outcome"
  >,
): Promise<void> {
  await tx
    .update(aiUsage)
    .set(used)
    .where(and(eq(aiUsage.workspaceId, workspaceId), eq(aiUsage.id, id)));
}

/** Tokens the workspace's answers have used this month (UTC), input and output together. */
export async function aiTokensThisMonth(tx: ScopedTx, workspaceId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sum(sql`${aiUsage.inputTokens} + ${aiUsage.outputTokens}`) })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.workspaceId, workspaceId),
        gte(
          aiUsage.createdAt,
          sql`date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`,
        ),
      ),
    );
  return Number(row?.total ?? 0);
}
