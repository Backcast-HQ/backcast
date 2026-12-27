// The assistant's custom metric drafts (ADR 0037), in process against a fake model: only an owner
// or admin gets the tool, the draft is checked as the Fields page's builder checks a save, nothing
// but the draft is stored, its numbers are checked against the turn, and it's the person's alone.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  envMasterKeyring,
  getAiDraft,
  listCustomMetrics,
  memberships,
  saveAiSettings,
  users,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { draftCustomMetric, type DraftWriter } from "../lib/ai-drafts.ts";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";
import { loadConversations } from "../lib/assistant/panel.ts";
import { listMetricTemplatesTool } from "../lib/mcp/tools.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const brand = randomUUID();
const other = randomUUID();
const ana = randomUUID(); // owner
const ben = randomUUID(); // member
const connection = randomUUID();
const now = () => new Date("2026-03-20T12:00:00Z");

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};
type Step = { call?: { tool: string; input: unknown }; text?: string };

/** A model that plays `steps` in order, keeping the prompts and tool names it was sent. */
function scripted(steps: Step[]) {
  const prompts: unknown[] = [];
  const tools: string[][] = [];
  let at = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      tools.push((options.tools ?? []).map((t) => t.name));
      const step = steps[Math.min(at++, steps.length - 1)] ?? {};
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
  return { model, prompts, tools };
}

const cpc = {
  key: "google_cpc",
  label: "Google cost per click",
  unit: "currency",
  direction: "down",
  definition: {
    kind: "calculated",
    op: "divide",
    left: { kind: "metric", key: "spend@google-ads" },
    right: { kind: "metric", key: "clicks@google-ads" },
  },
} as const;

const spendQuery = {
  tool: "query_metrics",
  input: {
    brand_id: brand,
    metrics: ["spend@google-ads"],
    from: "2026-03-01",
    to: "2026-03-19",
    granularity: "total",
  },
};

describe.runIf(adminUrl)("assistant drafts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const writer = (userId: string, brandId: string | null = brand): DraftWriter => ({
    workspaceId: A,
    userId,
    brandId,
    origin: { source: "mcp", apiKeyId: "bk_test", clientName: "Test client" },
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_assistant_drafts");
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
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `ad${A.slice(0, 8)}` });
      await tx.insert(memberships).values([
        { workspaceId: A, userId: ana, role: "owner" },
        { workspaceId: A, userId: ben, role: "member" },
      ]);
      for (const id of [brand, other]) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name: id === brand ? "Acme" : "Other",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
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

  const asks = (steps: Step[]) => {
    const s = scripted(steps);
    const deps: AskDeps = { db: conn, vault, now, model: () => s.model };
    return { deps, ...s };
  };
  const question = (userId: string, over: Partial<Parameters<typeof ask>[1]> = {}) => ({
    workspaceId: A,
    userId,
    brandId: brand,
    conversationId: null,
    question: "Make me a Google cost per click metric",
    ...over,
  });

  it("drafts for an owner, checks its numbers against the turn, and saves nothing else", async () => {
    const s = asks([
      { call: spendQuery },
      {
        call: {
          tool: "draft_custom_metric",
          input: {
            brand_id: brand,
            summary: "Google Ads spend ($201.00 this month) over its clicks, about $9.99 each.",
            ...cpc,
          },
        },
      },
      { text: "A draft of Google cost per click is waiting for you below." },
    ]);
    const outcome = await ask(s.deps, question(ana));
    if (!outcome.ok) throw new Error(outcome.message);
    expect(s.tools[0]).toContain("draft_custom_metric");
    expect(JSON.stringify(s.prompts[0])).toContain("draft custom metrics");
    expect(outcome.drafts).toEqual([
      {
        id: expect.any(String),
        kind: "custom_metric",
        label: "Google cost per click",
        summary: "Google Ads spend ($201.00 this month) over its clicks, about $9.99 each.",
        flagged: 1,
      },
    ]);
    const id = outcome.drafts[0]?.id ?? "";
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) => getAiDraft(tx, id, now()));
    expect(stored).toMatchObject({
      status: "open",
      source: "assistant",
      model: "local-model",
      payload: cpc,
      checks: { flagged: [{ field: "summary", text: "$9.99" }] },
    });
    // Ben can't see it; nothing was added to the brand's metrics.
    expect(
      await conn.tenant.withWorkspaceUser(A, ben, (tx) => getAiDraft(tx, id, now())),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(A, (tx) => listCustomMetrics(tx, brand))).toEqual([]);
    // The answer's card comes back when the conversation is opened again.
    const reopened = await loadConversations(conn, A, ana, brand, outcome.conversationId);
    expect(reopened?.open?.messages[1]?.drafts?.map((d) => d.id)).toEqual([id]);
    // It records the conversation it was made in, which the first question only then made.
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    const { rows } = await admin.query<{ conversation_id: string }>(
      "select conversation_id from ai_drafts where id = $1",
      [id],
    );
    await admin.end();
    expect(rows[0]?.conversation_id).toBe(outcome.conversationId);
  });

  it("offers no draft tool to a member, or in a read-only workspace", async () => {
    const member = asks([{ text: "Only owners and admins can build metrics." }]);
    await ask(member.deps, question(ben));
    expect(member.tools[0]).not.toContain("draft_custom_metric");
    expect(member.tools[0]).toContain("list_metric_templates");
    expect(JSON.stringify(member.prompts[0])).toContain("you can't change anything");
    const locked = asks([{ text: "This workspace is read only." }]);
    await ask(locked.deps, question(ana, { readOnly: true }));
    expect(locked.tools[0]).not.toContain("draft_custom_metric");
    // Called directly anyway, a member is refused.
    expect(
      await draftCustomMetric({ db: conn }, writer(ben), { brand_id: brand, summary: "x", ...cpc }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
  });

  it("refuses what the builder would refuse, and another brand for a scoped writer", async () => {
    const bad = await draftCustomMetric({ db: conn }, writer(ana), {
      brand_id: brand,
      summary: "Spend per order",
      ...cpc,
      definition: { kind: "metric", key: "orders@shopify" },
    });
    expect(bad).toMatchObject({ ok: false, error: { error: { code: "invalid_request" } } });
    expect(
      await draftCustomMetric({ db: conn }, writer(ana), {
        brand_id: other,
        summary: "x",
        ...cpc,
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
    expect(
      await draftCustomMetric({ db: conn }, writer(ana), {
        brand_id: brand,
        summary: "x",
        template: { id: "no_such_template", platforms: [] },
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "invalid_request" } } });
  });

  it("drafts from a template the brand can use, and flags every number for MCP", async () => {
    const listed = await listMetricTemplatesTool(
      { db: conn },
      { workspaceId: A, memberId: null, brandId: brand, targets: "internal" },
      { brand_id: brand },
    );
    if (!listed.ok) throw new Error("unreachable");
    const usable = listed.result.templates.filter((t) => t.usable).map((t) => t.id);
    expect(usable).toContain("cpc_ad_platforms");
    expect(usable).not.toContain("roas_shopify");
    const drafted = await draftCustomMetric({ db: conn }, writer(ana, null), {
      brand_id: brand,
      summary: "Cost per click across 1 platform",
      template: { id: "cpc_ad_platforms", platforms: ["google-ads"] },
    });
    if (!drafted.ok) throw new Error(drafted.error.error.message);
    expect(drafted.result).toMatchObject({ key: "cpc_ad_platforms", flagged: 1 });
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, drafted.result.draft_id),
    );
    expect(stored).toMatchObject({ source: "mcp", clientName: "Test client" });
  });
});
