// The assistant's conversation and usage helpers (ADR 0024): a person reads, adds to and deletes
// only their own conversations; usage counts stay in their workspace.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aiTokensThisMonth,
  aiUsage,
  appendMessages,
  brands,
  connect,
  conversationTitle,
  createConversation,
  deleteConversation,
  finishAiUsage,
  getConversation,
  listConversations,
  memberships,
  reserveAiUsage,
  users,
  workspaces,
  type AiLimits,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ana = randomUUID();
const ben = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

describe("conversationTitle", () => {
  it("takes the first line, cut at a word", () => {
    expect(conversationTitle("  How was spend?\nAnd orders?")).toBe("How was spend?");
    expect(conversationTitle("")).toBe("New conversation");
    const long = conversationTitle(`${"word ".repeat(30)}end`);
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("word…")).toBe(true);
  });
});

describe.runIf(adminUrl)("AI conversations and usage", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const as = <T>(ws: string, user: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspaceUser(ws, user, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_ai_conversations");
    conn = connect(db.appUrl, { max: 4 });
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, brand] of [
      [A, brandA],
      [B, brandB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `aic${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: ana, role: "owner" },
          { workspaceId: ws, userId: ben, role: "member" },
        ]);
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "Brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("saves a person's turns in order, and lists their conversations latest first", async () => {
    const first = await as(A, ben, (tx) => createConversation(tx, A, ben, brandA, "First"));
    const second = await as(A, ben, (tx) => createConversation(tx, A, ben, brandA, "Second"));
    await as(A, ben, (tx) =>
      appendMessages(tx, A, ben, first, [
        { role: "user", content: "Spend?" },
        {
          role: "assistant",
          content: "Spend was $10.",
          toolCalls: [{ tool: "query_metrics", input: { metrics: ["spend"] } }],
          checked: { checked: 1, flagged: [], stale: false },
          model: "a-model",
        },
      ]),
    );
    const got = await as(A, ben, (tx) => getConversation(tx, A, ben, first));
    expect(got?.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "Spend?"],
      ["assistant", "Spend was $10."],
    ]);
    expect(got?.messages[1]).toMatchObject({
      toolCalls: [{ tool: "query_metrics" }],
      checked: { checked: 1 },
      model: "a-model",
    });
    // The answered conversation moved to the top.
    const listed = await as(A, ben, (tx) => listConversations(tx, A, ben, brandA));
    expect(listed.map((c) => c.id)).toEqual([first, second]);
  });

  it("never shows, adds to or deletes another person's conversation, owners included", async () => {
    const mine = await as(A, ben, (tx) => createConversation(tx, A, ben, brandA, "Mine"));
    // Ana, an owner, asks for Ben's by id, as herself or naming him: RLS shows her nothing.
    expect(await as(A, ana, (tx) => getConversation(tx, A, ana, mine))).toBeNull();
    expect(await as(A, ana, (tx) => getConversation(tx, A, ben, mine))).toBeNull();
    expect(await as(A, ana, (tx) => listConversations(tx, A, ben, brandA))).toEqual([]);
    expect(await as(A, ana, (tx) => deleteConversation(tx, A, ben, mine))).toBe(false);
    await expect(
      as(A, ana, (tx) => appendMessages(tx, A, ben, mine, [{ role: "user", content: "hi" }])),
    ).rejects.toThrow();
    // Nor from another workspace.
    expect(await as(B, ben, (tx) => getConversation(tx, A, ben, mine))).toBeNull();
    // Ben deletes his own.
    expect(await as(A, ben, (tx) => deleteConversation(tx, A, ben, mine))).toBe(true);
    expect(await as(A, ben, (tx) => getConversation(tx, A, ben, mine))).toBeNull();
  });

  it("reserves a row per question within the limits, and fills it in after", async () => {
    const asker = (userId: string, brandId = brandA) => ({
      userId,
      brandId,
      provider: "anthropic",
      model: "a-model",
    });
    const limits: AiLimits = { perPerson: 2, windowMs: 60_000, monthlyTokens: 200 };
    const reserve = (ws: string, userId: string, over: Partial<AiLimits> = {}) =>
      conn.tenant.withWorkspace(ws, (tx) =>
        reserveAiUsage(tx, ws, asker(userId, ws === A ? brandA : brandB), {
          ...limits,
          ...over,
        }),
      );
    const first = await reserve(A, ben);
    if (!first.ok) throw new Error("refused");
    // Until it's filled in it counts as a question, with no tokens, ended as stopped.
    const [pending] = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(aiUsage));
    expect(pending).toMatchObject({ outcome: "stopped", inputTokens: 0, userId: ben });
    await conn.tenant.withWorkspace(A, (tx) =>
      finishAiUsage(tx, A, first.id, {
        inputTokens: 100,
        outputTokens: 20,
        tools: ["query_metrics"],
        numbersChecked: 1,
        numbersFlagged: 0,
        outcome: "answered",
      }),
    );
    expect(await conn.tenant.withWorkspace(A, (tx) => aiTokensThisMonth(tx, A))).toBe(120);
    // Another workspace can't fill in A's row, or read A's tokens by naming it.
    await conn.tenant.withWorkspace(B, (tx) =>
      finishAiUsage(tx, A, first.id, {
        inputTokens: 0,
        outputTokens: 0,
        tools: [],
        numbersChecked: 0,
        numbersFlagged: 0,
        outcome: "failed",
      }),
    );
    expect(await conn.tenant.withWorkspace(A, (tx) => aiTokensThisMonth(tx, A))).toBe(120);
    expect(await conn.tenant.withWorkspace(B, (tx) => aiTokensThisMonth(tx, A))).toBe(0);

    // The rate is per person: Ben has one more, Ana has two.
    expect((await reserve(A, ben)).ok).toBe(true);
    expect(await reserve(A, ben)).toEqual({ ok: false, reason: "rate_limited" });
    expect((await reserve(A, ana)).ok).toBe(true);
    // Another workspace's rows don't count toward A's.
    expect((await reserve(B, ben)).ok).toBe(true);

    // The month's tokens are the workspace's, across people.
    expect(await reserve(A, ana, { monthlyTokens: 120 })).toEqual({
      ok: false,
      reason: "over_limit",
    });
    expect((await reserve(A, ana, { monthlyTokens: null })).ok).toBe(true);
  });

  it("counts only this month's tokens, from the first instant of the month in UTC", async () => {
    const W = randomUUID();
    const now = await conn.tenant.withWorkspace(W, async (tx) => {
      await tx.insert(workspaces).values({ id: W, name: "w", slug: `aic${W.slice(0, 8)}` });
      const { rows } = await tx.execute<{ start: string }>(
        sql`select (date_trunc('month', now() at time zone 'UTC') at time zone 'UTC')::text as start`,
      );
      return new Date(rows[0]?.start as string);
    });
    const row = (createdAt: Date, tokens: number) => ({
      workspaceId: W,
      id: randomUUID(),
      provider: "anthropic",
      model: "m",
      inputTokens: tokens,
      outcome: "answered" as const,
      createdAt,
    });
    await conn.tenant.withWorkspace(W, (tx) =>
      tx.insert(aiUsage).values([row(new Date(+now - 1), 1000), row(now, 7)]),
    );
    expect(await conn.tenant.withWorkspace(W, (tx) => aiTokensThisMonth(tx, W))).toBe(7);
  });

  it("lets only one of two questions asked at once through the last place", async () => {
    const limits: AiLimits = { perPerson: 1, windowMs: 60_000, monthlyTokens: null };
    const who = { userId: randomUUID(), brandId: brandA, provider: "anthropic", model: "m" };
    const both = await Promise.all(
      [0, 1].map(() =>
        conn.tenant.withWorkspace(A, async (tx) => {
          const r = await reserveAiUsage(tx, A, who, limits);
          // Hold the transaction open, as a slow question would, so the two overlap.
          await tx.execute(sql`select pg_sleep(0.2)`);
          return r.ok;
        }),
      ),
    );
    expect(both.sort()).toEqual([false, true]);
  });
});
