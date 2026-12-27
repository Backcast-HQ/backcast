// Asking the assistant (ADR 0024), end to end in process against a fake model: the brand check, the
// read tools as the person on their brand, the number check, the private conversation, the usage
// row, and the limits. No provider, no network.
import { randomBytes, randomUUID } from "node:crypto";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import {
  adCampaignDaily,
  aiUsage,
  brands,
  connect,
  connections,
  createConversation,
  createReport,
  ensureDashboard,
  envMasterKeyring,
  getConversation,
  memberships,
  saveAiSettings,
  setMemberAccess,
  users,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ask, RATE_LIMIT, STOPPED, type AskDeps } from "../lib/assistant/ask.ts";
import { loadConversations } from "../lib/assistant/panel.ts";
import {
  listBrandsTool,
  listMetricsTool,
  syncStatusTool,
  type ToolReader,
} from "../lib/mcp/tools.ts";
import { queryAs } from "../lib/query-api.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const other = randomUUID(); // a second brand in A
const brandB = randomUUID();
const ana = randomUUID();
const ben = randomUUID();
const connection = randomUUID();
const now = () => new Date("2026-03-20T12:00:00Z");

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};
type Step = { call?: { tool: string; input: unknown }; text?: string; fail?: boolean };

/** A model that plays `steps` in order, keeping the prompts it was sent. */
function scripted(steps: Step[]) {
  const prompts: unknown[] = [];
  let at = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      const step = steps[Math.min(at++, steps.length - 1)] ?? {};
      if (step.fail) {
        throw new APICallError({
          message: "bad request",
          url: "http://localhost:11434/v1",
          requestBodyValues: {},
          statusCode: 400,
        });
      }
      const content = step.call
        ? [
            {
              type: "tool-call",
              toolCallId: `c${at}`,
              toolName: step.call.tool,
              input: JSON.stringify(step.call.input),
            },
          ]
        : [{ type: "text", text: step.text ?? "" }];
      return {
        content,
        finishReason: { unified: step.call ? "tool-calls" : "stop", raw: undefined },
        usage,
        warnings: [],
      } as never;
    },
  });
  return { model, prompts };
}

const spendQuery = (brandId: string) => ({
  tool: "query_metrics",
  input: {
    brand_id: brandId,
    metrics: ["spend@google-ads"],
    from: "2026-03-01",
    to: "2026-03-19",
    granularity: "total",
  },
});

describe.runIf(adminUrl)("ask", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const deps = (steps: Step[]): AskDeps & { prompts: unknown[] } => {
    const { model, prompts } = scripted(steps);
    return { db: conn, vault, now, model: () => model, prompts };
  };
  const question = (over: Partial<Parameters<typeof ask>[1]> = {}) => ({
    workspaceId: A,
    userId: ben,
    brandId: brand,
    conversationId: null,
    question: "What did we spend this month?",
    ...over,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_assistant");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      } as unknown as NodeJS.ProcessEnv),
    );
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, brands_] of [
      [A, [brand, other]],
      [B, [brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `as${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: ana, role: "owner" },
          { workspaceId: ws, userId: ben, role: "member" },
        ]);
        for (const id of brands_) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: id === brand ? "Acme" : "Other",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: A,
        id: connection,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: "1",
        name: "Google",
      });
      for (const date of ["2026-03-10", "2026-03-11"]) {
        await tx.insert(adCampaignDaily).values({
          workspaceId: A,
          connectionId: connection,
          date,
          campaignId: "c1",
          sourceTz: "UTC",
          currency: "USD",
          impressions: 1000,
          clicks: 10,
          spend: "100.50",
          runId: randomUUID(),
        });
      }
      await saveAiSettings(tx, vault, A, {
        provider: "openai_compatible",
        model: "local-model",
        baseUrl: "http://localhost:11434/v1",
        key: "none",
        monthlyTokenLimit: null,
        updatedBy: ana,
      });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("answers from the brand's data, checks the numbers, and saves a private conversation", async () => {
    const d = deps([
      { call: spendQuery(brand) },
      { text: "You spent $201.00 from 1 to 19 March." },
    ]);
    const started: string[] = [];
    const first = await ask(d, question({ onToolCall: (tool) => started.push(tool) }));
    // The chat hears of each tool call as it starts, and gets the calls with the answer.
    expect(started).toEqual(["query_metrics"]);
    expect(first).toMatchObject({ toolCalls: [{ tool: "query_metrics" }] });
    expect(first).toMatchObject({
      ok: true,
      outcome: "answered",
      text: "You spent $201.00 from 1 to 19 March.",
      byModel: true,
      check: { checked: 1, flagged: [], stale: false },
      model: "local-model",
    });
    if (!first.ok) throw new Error("unreachable");
    // The system prompt names the brand as data, with today in its zone.
    const system = JSON.stringify((d.prompts[0] as { content: string }[])[0]);
    expect(system).toContain(brand);
    expect(system).toContain("2026-03-20");

    const saved = await conn.tenant.withWorkspaceUser(A, ben, (tx) =>
      getConversation(tx, A, ben, first.conversationId),
    );
    expect(saved?.title).toBe("What did we spend this month?");
    expect(saved?.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(saved?.messages[1]).toMatchObject({
      toolCalls: [{ tool: "query_metrics" }],
      checked: { outcome: "answered", checked: 1, flagged: [] },
      model: "local-model",
    });
    // Nobody else sees it: not an owner, not by id.
    expect(
      await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
        getConversation(tx, A, ana, first.conversationId),
      ),
    ).toBeNull();
    // The launcher lists and opens it for Ben only, on its own brand only.
    const benSees = await loadConversations(conn, A, ben, brand, first.conversationId);
    expect(benSees?.conversations.map((c) => c.id)).toContain(first.conversationId);
    expect(benSees?.open?.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const anaSees = await loadConversations(conn, A, ana, brand, first.conversationId);
    expect(anaSees).toEqual({ conversations: [], open: null });
    expect(await loadConversations(conn, A, ben, other, first.conversationId)).toEqual({
      conversations: [],
      open: null,
    });
    // A brand of another workspace, named under this one: no such brand.
    expect(await loadConversations(conn, A, ben, brandB, null)).toBeNull();

    // A follow-up sends the earlier text, never the earlier tool results.
    const d2 = deps([{ text: "Ask me for a period." }]);
    const second = await ask(
      d2,
      question({ conversationId: first.conversationId, question: "And?" }),
    );
    expect(second).toMatchObject({ ok: true, conversationId: first.conversationId });
    const sent = d2.prompts[0] as { role: string }[];
    expect(sent.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(JSON.stringify(sent)).not.toContain('backcast-data tool=\\"query_metrics');

    // Ana can't continue Ben's conversation.
    expect(
      await ask(
        deps([{ text: "x" }]),
        question({ userId: ana, conversationId: first.conversationId }),
      ),
    ).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("tells the model the page asked from, and a saved report's name only on its own brand", async () => {
    const definition = {
      version: 1,
      controls: [
        { id: "range", type: "date_range", default: "last_month", interactive: true },
        { id: "compare", type: "compare", default: "previous_period", interactive: true },
      ],
      tabs: [
        { id: "t", name: "T", modules: [{ id: "k", type: "kpis", metrics: ["revenue@shopify"] }] },
      ],
    };
    const make = (ws: string, brandId: string, name: string) =>
      conn.tenant.withWorkspace(ws, (tx) =>
        createReport(tx, { brandId, name, definition, userId: ana }),
      );
    const mine = await make(A, brand, "Weekly pulse");
    const elsewhere = await make(A, other, "Other brand report");
    const otherWorkspace = await make(B, brandB, "Other workspace report");
    const systemFor = async (page: string) => {
      const d = deps([{ text: "Noted." }]);
      expect(await ask(d, question({ page }))).toMatchObject({ ok: true });
      return (d.prompts[0] as { content: string }[])[0]?.content ?? "";
    };
    // The Overview before the brand has a Dashboard: no period.
    expect(await systemFor(`/w/x/b/${brand}`)).toContain('{"page":"Overview"}');
    // Then its Dashboard's range, the reader's pick or its default, as complete days in the
    // brand's zone (today is 2026-03-20).
    await conn.tenant.withWorkspace(A, (tx) =>
      ensureDashboard(tx, { brandId: brand, name: "Dashboard", definition, userId: ana }),
    );
    const c = encodeURIComponent(JSON.stringify({ range: "last_7_days" }));
    expect(await systemFor(`/w/x/b/${brand}?c=${c}`)).toContain(
      '{"page":"Overview","period":{"from":"2026-03-13","to":"2026-03-19"}}',
    );
    expect(await systemFor(`/b/${brand}`)).toContain(
      '{"page":"Overview","period":{"from":"2026-02-01","to":"2026-02-28"}}',
    );
    expect(await systemFor(`/b/${brand}/reports/${mine.id}`)).toContain(
      '{"page":"Saved report","report":"Weekly pulse"}',
    );
    // Another brand's report, or another workspace's, under this brand's address: no page at all.
    for (const r of [elsewhere, otherWorkspace]) {
      const system = await systemFor(`/b/${brand}/reports/${r.id}`);
      expect(system).not.toContain('report"');
      expect(system).not.toContain('tool="page"');
    }
    // A page of another brand isn't this one's.
    expect(await systemFor(`/b/${other}/efforts`)).not.toContain('tool="page"');
    // Six answers, each a few transactions: more than the default five seconds on a busy machine.
  }, 30_000);

  it("flags a number that isn't in the results, and records the usage", async () => {
    const result = await ask(
      deps([{ call: spendQuery(brand) }, { text: "You spent $250 this month." }]),
      question(),
    );
    expect(result).toMatchObject({ ok: true, check: { checked: 1, flagged: [{ text: "$250" }] } });
    const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(aiUsage));
    expect(rows.at(-1)).toMatchObject({
      userId: ben,
      brandId: brand,
      provider: "openai_compatible",
      inputTokens: 200,
      outputTokens: 40,
      tools: ["query_metrics"],
      numbersChecked: 1,
      numbersFlagged: 1,
      outcome: "answered",
    });
  });

  it("counts what a failed answer used, and saves text with NUL in it", async () => {
    const failed = await ask(deps([{ call: spendQuery(brand) }, { fail: true }]), question());
    expect(failed).toMatchObject({ ok: true, outcome: "failed", byModel: false });
    const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(aiUsage));
    expect(rows.at(-1)).toMatchObject({
      inputTokens: 100,
      outputTokens: 20,
      tools: ["query_metrics"],
      outcome: "failed",
    });

    const nul = await ask(
      deps([
        { call: { ...spendQuery(brand), input: { ...spendQuery(brand).input, x: "a\u0000" } } },
        { text: "Spent\u0000 $201.00." },
      ]),
      question({ question: "Spend\u0000?" }),
    );
    expect(nul).toMatchObject({ ok: true, text: "Spent $201.00." });
    if (!nul.ok) throw new Error("unreachable");
    const saved = await conn.tenant.withWorkspaceUser(A, ben, (tx) =>
      getConversation(tx, A, ben, nul.conversationId),
    );
    expect(saved?.messages.map((m) => m.content)).toEqual(["Spend?", "Spent $201.00."]);
  });

  it("reads only the brand it's on: another brand in the workspace is forbidden", async () => {
    const d = deps([{ call: spendQuery(other) }, { text: "I can't read that brand." }]);
    await ask(d, question());
    expect(JSON.stringify(d.prompts[1])).toContain("forbidden");
  });

  it("lists only the brand it's on, though the workspace has two", async () => {
    const d = deps([{ call: { tool: "list_brands", input: {} } }, { text: "Acme." }]);
    await ask(d, question());
    const result = JSON.stringify(d.prompts[1]);
    expect(result).toContain(brand);
    expect(result).not.toContain(other);
  });

  it("refuses a brand outside the workspace, and a workspace that isn't set up", async () => {
    expect(await ask(deps([]), question({ brandId: brandB }))).toMatchObject({
      ok: false,
      reason: "not_found",
    });
    expect(await ask(deps([]), question({ workspaceId: B, brandId: brandB }))).toMatchObject({
      ok: false,
      reason: "not_set_up",
    });
    expect(await ask(deps([]), question({ question: "  " }))).toMatchObject({ reason: "empty" });
  });

  it("says so when the model gives no answer within the limits", async () => {
    const result = await ask(
      { ...deps([{ call: spendQuery(brand) }]), limits: { toolCalls: 1 } },
      question(),
    );
    expect(result).toMatchObject({ ok: true, outcome: "stopped", text: STOPPED, byModel: false });
  });

  it("holds a person to the rate, and the workspace to its monthly tokens", async () => {
    // Ana has asked nothing; fill her window.
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(aiUsage).values(
        Array.from({ length: RATE_LIMIT }, () => ({
          workspaceId: A,
          id: randomUUID(),
          userId: ana,
          brandId: brand,
          provider: "openai_compatible",
          model: "local-model",
          outcome: "answered" as const,
          // The windows run on the database's clock, not the app's.
          createdAt: new Date(Date.now() - 1000),
        })),
      ),
    );
    expect(await ask(deps([]), question({ userId: ana }))).toMatchObject({
      ok: false,
      reason: "rate_limited",
    });
    // A limit below what the month has used stops everyone.
    await conn.tenant.withWorkspace(A, (tx) =>
      saveAiSettings(tx, vault, A, {
        provider: "openai_compatible",
        model: "local-model",
        baseUrl: "http://localhost:11434/v1",
        key: "none",
        monthlyTokenLimit: 100,
        updatedBy: ana,
      }),
    );
    expect(await ask(deps([]), question())).toMatchObject({ ok: false, reason: "over_limit" });
  });

  describe("someone held to one brand (ADR 0060)", () => {
    const reader = (memberId: string | null): ToolReader => ({
      workspaceId: A,
      memberId,
      brandId: null,
      targets: "internal",
    });
    const hold = (brandIds: string[] | null) =>
      conn.tenant.withWorkspace(A, (tx) => setMemberAccess(tx, ben, { role: "member", brandIds }));
    const query = {
      brand_id: brand,
      metrics: ["spend@google-ads"],
      from: "2026-03-01",
      to: "2026-03-19",
      granularity: "total" as const,
    };
    afterEach(async () => {
      await hold(null);
    });

    it("reads their brands through every tool, and finds no other", async () => {
      await hold([other]);
      const mine = await listBrandsTool({ db: conn }, reader(ben));
      expect(mine).toMatchObject({ ok: true, result: { brands: [{ id: other }] } });
      const missing = { ok: false, error: { error: { code: "not_found" } } };
      expect(await listMetricsTool({ db: conn }, reader(ben), { brand_id: brand })).toMatchObject(
        missing,
      );
      expect(await syncStatusTool({ db: conn }, reader(ben), { brand_id: brand })).toMatchObject(
        missing,
      );
      expect((await queryAs({ db: conn }, reader(ben), query)).outcome).toMatchObject(missing);
      // An API key is the workspace's, and reads what it was made for.
      expect((await queryAs({ db: conn }, reader(null), query)).outcome).toMatchObject({
        ok: true,
      });
      expect(await listBrandsTool({ db: conn }, reader(null))).toMatchObject({
        result: { brands: [{}, {}] },
      });
    });

    it("can't ask about a brand they don't have, or open what they asked before", async () => {
      const d = deps([{ text: "Hello." }]);
      const asked = await conn.tenant.withWorkspaceUser(A, ben, (tx) =>
        createConversation(tx, A, ben, brand, "Acme's spend"),
      );
      await hold([other]);
      expect(await ask(d, question())).toMatchObject({ ok: false, reason: "not_found" });
      expect(await ask(d, question({ conversationId: asked }))).toMatchObject({
        ok: false,
        reason: "not_found",
      });
      expect(await loadConversations(conn, A, ben, brand, asked)).toBeNull();
      expect(await loadConversations(conn, A, ben, other, asked)).toEqual({
        conversations: [],
        open: null,
      });
    });

    it("reads nothing more once they've left, mid-answer", async () => {
      const gone = reader(randomUUID());
      expect((await queryAs({ db: conn }, gone, query)).outcome).toMatchObject({
        error: { error: { code: "not_found" } },
      });
      expect(await listMetricsTool({ db: conn }, gone, { brand_id: brand })).toMatchObject({
        error: { error: { code: "not_found" } },
      });
    });
  });
});
