// The assistant's conversation and usage helpers (ADR 0024): a person reads, adds to and deletes
// only their own conversations; usage counts stay in their workspace.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aiAsksSince,
  aiTokensSince,
  appendMessages,
  brands,
  connect,
  conversationTitle,
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  memberships,
  recordAiUsage,
  users,
  workspaces,
  type AiUsageRow,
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

  it("counts tokens per workspace and asks per person", async () => {
    const row = (over: Partial<AiUsageRow>): AiUsageRow => ({
      userId: ben,
      brandId: brandA,
      provider: "anthropic",
      model: "a-model",
      inputTokens: 100,
      outputTokens: 20,
      tools: ["query_metrics"],
      numbersChecked: 1,
      numbersFlagged: 0,
      outcome: "answered",
      ...over,
    });
    const since = new Date(Date.now() - 60_000);
    await conn.tenant.withWorkspace(A, async (tx) => {
      await recordAiUsage(tx, A, row({}));
      await recordAiUsage(tx, A, row({ userId: ana, inputTokens: 5, outputTokens: 5 }));
    });
    await conn.tenant.withWorkspace(B, (tx) =>
      recordAiUsage(tx, B, row({ brandId: brandB, inputTokens: 1000 })),
    );
    expect(await conn.tenant.withWorkspace(A, (tx) => aiTokensSince(tx, A, since))).toBe(130);
    expect(await conn.tenant.withWorkspace(A, (tx) => aiAsksSince(tx, A, ben, since))).toBe(1);
    expect(await conn.tenant.withWorkspace(B, (tx) => aiTokensSince(tx, B, since))).toBe(1020);
    // Another workspace's counts can't be read by naming it.
    expect(await conn.tenant.withWorkspace(B, (tx) => aiTokensSince(tx, A, since))).toBe(0);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => aiTokensSince(tx, A, new Date(Date.now() + 1e6))),
    ).toBe(0);
  });
});
