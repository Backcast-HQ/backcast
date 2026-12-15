// The assistant with metrics by source on (ADR 0042, step 8), end to end in process against a fake
// model and a real database: the prompt's rules on sources, a blend's number checked against the
// blend and its parts re-run as the person, flagged when it isn't stated as the team's blend, and a
// number the model made by adding two sources flagged however it's worded. Each workspace reads its
// own blend of the same key.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createBlend,
  envMasterKeyring,
  memberships,
  saveAiSettings,
  users,
  Vault,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkBlend } from "@backcast/semantic";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const metaB = randomUUID();
const now = () => new Date("2026-12-15T12:00:00Z");

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};
type Step = { call?: { tool: string; input: unknown }; text?: string };

/** A model that plays `steps` in order, keeping the prompts it was sent. */
function scripted(steps: Step[]) {
  const prompts: unknown[] = [];
  let at = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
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
  return { model, prompts };
}

const november = (brandId: string, metrics: string[]) => ({
  tool: "query_metrics",
  input: { brand_id: brandId, metrics, from: "2026-11-01", to: "2026-11-30", granularity: "total" },
});

const adRow = (workspaceId: string, connectionId: string, date: string, spend: string) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: `c-${connectionId.slice(0, 4)}`,
  sourceTz: "UTC",
  currency: "USD",
  impressions: 1000,
  clicks: 10,
  spend,
  runId: randomUUID(),
});

describe.runIf(adminUrl)("the assistant by source", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const deps = (steps: Step[], sourced = true): AskDeps & { prompts: unknown[] } => {
    const { model, prompts } = scripted(steps);
    return { db: conn, vault, now, model: () => model, prompts, sourced };
  };
  const question = (workspaceId = A, brandId = brand) => ({
    workspaceId,
    userId: user,
    brandId,
    conversationId: null,
    question: "What did we spend on ads in November?",
  });
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_assistant_sources");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      } as unknown as NodeJS.ProcessEnv),
    );
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-11-01', '2026-11-30')",
    );
    await admin.end();
    await conn.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, b, accounts] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
        ],
      ],
      [B, brandB, [[metaB, "meta-ads"]]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `s${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "Acme",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          accounts.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: provider,
            accountTimeZone: "UTC",
          })),
        );
        await saveAiSettings(tx, vault, ws, {
          provider: "openai_compatible",
          model: "local-model",
          baseUrl: "http://localhost:11434/v1",
          key: "none",
          monthlyTokenLimit: null,
          updatedBy: user,
        });
      });
    }
    await inWs(A, (tx) =>
      tx
        .insert(adCampaignDaily)
        .values([adRow(A, google, "2026-11-02", "150"), adRow(A, meta, "2026-11-03", "80")]),
    );
    await inWs(B, (tx) => tx.insert(adCampaignDaily).values(adRow(B, metaB, "2026-11-03", "9")));
    const blend = {
      key: "total_ad_spend",
      label: "Total ad spend",
      direction: "neutral" as const,
      definition: { kind: "sum" as const, parts: ["spend@google-ads", "spend@meta-ads"] },
    };
    await inWs(A, (tx) =>
      createBlend(tx, { workspaceId: A, brandId: brand, userId: user, blend }, checkBlend),
    );
    // Workspace B's blend of the same key reads only its Meta spend.
    await inWs(B, (tx) =>
      createBlend(
        tx,
        {
          workspaceId: B,
          brandId: brandB,
          userId: user,
          blend: { ...blend, definition: { kind: "sum", parts: ["spend@meta-ads"] } },
        },
        checkBlend,
      ),
    );
  }, 120_000);

  // The query API reads the flag too.
  beforeEach(() => void vi.stubEnv("BACKCAST_SOURCED_METRICS", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("tells the model the rules on sources only while they're on", async () => {
    const on = deps([{ text: "Ask me for a period." }]);
    await ask(on, question());
    expect(JSON.stringify(on.prompts[0])).toContain("never adds sources together on its own");
    const off = deps([{ text: "Ask me for a period." }], false);
    await ask(off, question());
    expect(JSON.stringify(off.prompts[0])).not.toContain("Sources:");
  });

  it("checks a blend's number against the blend and its parts, run again", async () => {
    const out = await ask(
      deps([
        { call: november(brand, ["blend.total_ad_spend"]) },
        {
          text: 'The team\'s blend "Total ad spend" was $230 in November: Google Ads $150 and Meta Ads $80.',
        },
      ]),
      question(),
    );
    expect(out).toMatchObject({
      ok: true,
      outcome: "answered",
      check: { checked: 3, flagged: [], stale: false },
    });
  });

  it("flags a blend's number stated without saying it's the team's blend", async () => {
    const out = await ask(
      deps([
        { call: november(brand, ["blend.total_ad_spend"]) },
        { text: "You spent $230 on ads in November." },
      ]),
      question(),
    );
    expect(out).toMatchObject({
      ok: true,
      check: { checked: 1, flagged: [{ text: "$230", reason: "blend_unnamed" }] },
    });
  });

  it("flags a number the model made by adding two sources", async () => {
    const out = await ask(
      deps([
        { call: november(brand, ["spend@google-ads", "spend@meta-ads"]) },
        { call: { tool: "compute", input: { op: "sum", values: ["150", "80"] } } },
        { text: "Google Ads spent $150 and Meta Ads $80, $230 in all." },
      ]),
      question(),
    );
    expect(out).toMatchObject({
      ok: true,
      check: { checked: 3, flagged: [{ text: "$230", reason: "adds_sources" }] },
    });
  });

  it("reads each workspace's own blend of the same key", async () => {
    const out = await ask(
      deps([
        { call: november(brandB, ["blend.total_ad_spend"]) },
        { text: 'The team\'s blend "Total ad spend" was $9, all Meta Ads.' },
      ]),
      question(B, brandB),
    );
    expect(out).toMatchObject({ ok: true, check: { checked: 1, flagged: [], stale: false } });
    // Workspace A's brand, asked from workspace B: no such brand.
    expect(await ask(deps([{ text: "x" }]), question(B, brand))).toMatchObject({
      ok: false,
      reason: "not_found",
    });
  });
});
