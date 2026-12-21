// The assistant's drafts (ADR 0037). A draft is its person's until it's accepted: RLS shows an
// open, discarded or expired draft only to the person it was made for, so these helpers run where
// app.user_id names them, in a transaction from `withWorkspaceUser` or inside `asPerson`.
//
// A payload is parsed with its kind's schema before it's written and again when it's opened, so a
// change of format needs no migration and nothing trusts what was stored.
import { randomUUID } from "node:crypto";
import {
  AI_DRAFT_OPEN_DAYS,
  AiDraftChecks,
  AiDraftKind,
  AiDraftSummary,
  parseAiDraftPayload,
  type AiDraftPayload,
  type AiDraftSource,
  type AiDraftStatus,
} from "@backcast/core";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { aiDrafts } from "./schema/ai.ts";
import type { ScopedTx } from "./tenant.ts";

/** The most open drafts one person may hold on a brand at once. */
export const MAX_OPEN_AI_DRAFTS = 50;

/** Who and what made a draft: the assistant in a conversation, or an MCP client on a key. */
export type AiDraftOrigin =
  | {
      source: Extract<AiDraftSource, "assistant">;
      conversationId: string | null;
      provider: string;
      model: string;
      promptVersion: string;
    }
  | { source: Extract<AiDraftSource, "mcp">; apiKeyId: string; clientName: string | null };

export interface NewAiDraft<K extends AiDraftKind = AiDraftKind> {
  workspaceId: string;
  brandId: string;
  /** The person it's for; app.user_id must name them. */
  userId: string;
  kind: K;
  payload: AiDraftPayload<K>;
  summary: string;
  checks: AiDraftChecks;
  origin: AiDraftOrigin;
  /** For a change: what it changes, and that thing's `updated_at` when the draft was made. */
  subject?: { id: string; seen: Date };
  now?: Date;
}

export interface AiDraftRecord<K extends AiDraftKind = AiDraftKind> {
  id: string;
  brandId: string;
  createdBy: string;
  kind: K;
  payload: AiDraftPayload<K>;
  summary: string;
  checks: AiDraftChecks;
  source: AiDraftSource;
  /** The model as its maker named it: the assistant's model, or the MCP client as reported. */
  model: string | null;
  clientName: string | null;
  status: AiDraftStatus;
  edited: boolean;
  resultId: string | null;
  /** For a change: what it changes, and that thing's `updated_at` when the draft was made. */
  subjectId: string | null;
  subjectSeen: Date | null;
  createdAt: Date;
  expiresAt: Date;
}

/** Thrown when a person already holds MAX_OPEN_AI_DRAFTS open drafts on the brand. */
export class TooManyAiDraftsError extends Error {
  constructor() {
    super(
      `You have ${MAX_OPEN_AI_DRAFTS} open drafts on this brand. Accept or discard some before drafting more.`,
    );
  }
}

/**
 * Runs `fn` with app.user_id naming `userId`, then unsets it, inside a transaction scoped to one
 * workspace (`withMember` leaves it unset). For an editor's action that opens or resolves its
 * person's draft in the same transaction as its save.
 */
export async function asPerson<T>(
  tx: ScopedTx,
  userId: string,
  fn: (tx: ScopedTx) => Promise<T>,
): Promise<T> {
  await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
  // On a throw the transaction rolls back, setting and all, so it's unset only on the way out.
  const result = await fn(tx);
  await tx.execute(sql`select set_config('app.user_id', '', true)`);
  return result;
}

/** Stores a draft that passed its tool's checks. Returns its id. */
export async function createAiDraft<K extends AiDraftKind>(
  tx: ScopedTx,
  draft: NewAiDraft<K>,
): Promise<string> {
  const kind = AiDraftKind.parse(draft.kind);
  const payload = parseAiDraftPayload(kind, draft.payload);
  const summary = AiDraftSummary.parse(draft.summary);
  const checks = AiDraftChecks.parse(draft.checks);
  const now = draft.now ?? new Date();
  const [open] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(aiDrafts)
    .where(
      and(
        eq(aiDrafts.createdBy, draft.userId),
        eq(aiDrafts.brandId, draft.brandId),
        eq(aiDrafts.status, "open"),
        gt(aiDrafts.expiresAt, now),
      ),
    );
  if ((open?.n ?? 0) >= MAX_OPEN_AI_DRAFTS) throw new TooManyAiDraftsError();
  const id = randomUUID();
  const o = draft.origin;
  await tx.insert(aiDrafts).values({
    workspaceId: draft.workspaceId,
    id,
    brandId: draft.brandId,
    createdBy: draft.userId,
    source: o.source,
    kind,
    payload: payload as Record<string, unknown>,
    summary,
    checks,
    ...(o.source === "assistant"
      ? {
          conversationId: o.conversationId,
          provider: o.provider,
          model: o.model,
          promptVersion: o.promptVersion,
        }
      : { apiKeyId: o.apiKeyId, clientName: o.clientName }),
    ...(draft.subject ? { subjectId: draft.subject.id, subjectSeen: draft.subject.seen } : {}),
    createdAt: now,
    expiresAt: new Date(now.getTime() + AI_DRAFT_OPEN_DAYS * 86_400_000),
  });
  return id;
}

const RECORD = {
  id: aiDrafts.id,
  brandId: aiDrafts.brandId,
  createdBy: aiDrafts.createdBy,
  kind: aiDrafts.kind,
  payload: aiDrafts.payload,
  summary: aiDrafts.summary,
  checks: aiDrafts.checks,
  source: aiDrafts.source,
  model: aiDrafts.model,
  clientName: aiDrafts.clientName,
  status: aiDrafts.status,
  edited: aiDrafts.edited,
  resultId: aiDrafts.resultId,
  subjectId: aiDrafts.subjectId,
  subjectSeen: aiDrafts.subjectSeen,
  createdAt: aiDrafts.createdAt,
  expiresAt: aiDrafts.expiresAt,
};

type Row = Pick<typeof aiDrafts.$inferSelect, keyof typeof RECORD>;

/** A row as a record, its payload parsed again; null for a kind or payload no longer valid. */
function toRecord(row: Row): AiDraftRecord | null {
  const kind = AiDraftKind.safeParse(row.kind);
  if (!kind.success) return null;
  try {
    return { ...row, kind: kind.data, payload: parseAiDraftPayload(kind.data, row.payload) };
  } catch {
    return null;
  }
}

/** An open draft past its time reads as expired, before the daily sweep marks it so. */
const live = (r: AiDraftRecord, now: Date): AiDraftRecord =>
  r.status === "open" && r.expiresAt <= now ? { ...r, status: "expired" } : r;

/** A draft the reader may see, or null: an open one only to its person, an accepted one to all. */
export async function getAiDraft(
  tx: ScopedTx,
  id: string,
  now: Date = new Date(),
): Promise<AiDraftRecord | null> {
  const [row] = await tx.select(RECORD).from(aiDrafts).where(eq(aiDrafts.id, id));
  const record = row ? toRecord(row) : null;
  return record ? live(record, now) : null;
}

/**
 * The person's open draft of `kind` on the brand, ready to fill its editor; null when it isn't
 * theirs, isn't open, has expired, or no longer parses.
 */
export async function openAiDraft<K extends AiDraftKind>(
  tx: ScopedTx,
  id: string,
  who: { userId: string; brandId: string; kind: K; now?: Date },
): Promise<AiDraftRecord<K> | null> {
  const draft = await getAiDraft(tx, id, who.now);
  if (
    !draft ||
    draft.status !== "open" ||
    draft.createdBy !== who.userId ||
    draft.brandId !== who.brandId ||
    draft.kind !== who.kind
  ) {
    return null;
  }
  return draft as AiDraftRecord<K>;
}

/** The person's open drafts on a brand, newest first. */
export async function listOpenAiDrafts(
  tx: ScopedTx,
  who: { userId: string; brandId: string; now?: Date },
): Promise<AiDraftRecord[]> {
  const rows = await tx
    .select(RECORD)
    .from(aiDrafts)
    .where(
      and(
        eq(aiDrafts.createdBy, who.userId),
        eq(aiDrafts.brandId, who.brandId),
        eq(aiDrafts.status, "open"),
        gt(aiDrafts.expiresAt, who.now ?? new Date()),
      ),
    )
    .orderBy(desc(aiDrafts.createdAt))
    .limit(MAX_OPEN_AI_DRAFTS);
  return rows.flatMap((r) => toRecord(r) ?? []);
}

/**
 * Marks the person's open draft accepted, recording what accepting made and whether they changed
 * it first. False when it isn't theirs, open and unexpired: the caller's transaction then rolls
 * back what it made.
 */
export async function acceptAiDraft(
  tx: ScopedTx,
  id: string,
  outcome: { userId: string; resultId: string; edited: boolean; now?: Date },
): Promise<boolean> {
  const now = outcome.now ?? new Date();
  const done = await tx
    .update(aiDrafts)
    .set({
      status: "accepted",
      resultId: outcome.resultId,
      edited: outcome.edited,
      resolvedBy: outcome.userId,
      resolvedAt: now,
    })
    .where(
      and(
        eq(aiDrafts.id, id),
        eq(aiDrafts.createdBy, outcome.userId),
        eq(aiDrafts.status, "open"),
        gt(aiDrafts.expiresAt, now),
      ),
    )
    .returning({ id: aiDrafts.id });
  return done.length === 1;
}

/** Discards the person's open draft. False when it isn't theirs and open. */
export async function discardAiDraft(
  tx: ScopedTx,
  id: string,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const done = await tx
    .update(aiDrafts)
    .set({ status: "discarded", resolvedBy: userId, resolvedAt: now })
    .where(and(eq(aiDrafts.id, id), eq(aiDrafts.createdBy, userId), eq(aiDrafts.status, "open")))
    .returning({ id: aiDrafts.id });
  return done.length === 1;
}

/**
 * Records the conversation the assistant's drafts were made in, once a first question's
 * conversation exists: they're made during the turn, before it's saved.
 */
export async function linkAiDraftsToConversation(
  tx: ScopedTx,
  ids: readonly string[],
  conversationId: string,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(aiDrafts)
    .set({ conversationId })
    .where(
      and(
        inArray(aiDrafts.id, [...ids]),
        eq(aiDrafts.source, "assistant"),
        isNull(aiDrafts.conversationId),
      ),
    );
}
