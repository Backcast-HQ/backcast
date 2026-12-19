// draft_lookup (ADR 0037, 0043), in process against a fake model: only an owner or admin gets the
// tool, a draft is checked by the lookup card's own save in a savepoint that's rolled back, nothing
// but the draft is stored, it only names values with no name yet, the names the model chose are
// checked for numbers, and it's the person's alone.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createLookup,
  envMasterKeyring,
  getAiDraft,
  listLookupChanges,
  listLookupEntries,
  listLookups,
  memberships,
  saveAiSettings,
  users,
  Vault,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { draftLookup, type DraftWriter } from "../lib/ai-drafts.ts";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";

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

/** A model that plays `steps` in order, keeping the tool names it was offered. */
function scripted(steps: Step[]) {
  const tools: string[][] = [];
  let at = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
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
  return { model, tools };
}

const campaignNames = {
  key: "campaign_names",
  label: "Campaign names",
  source: "google-ads",
  dimension: "campaign_name",
};

describe.runIf(adminUrl)("draft_lookup", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  let named = "";
  const writer = (userId: string, brandId: string | null = brand): DraftWriter => ({
    workspaceId: A,
    userId,
    brandId,
    origin: { source: "mcp", apiKeyId: "bk_test", clientName: null },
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
    question: "Name my Google campaigns",
    ...over,
  });
  const entriesOf = (id: string) =>
    withMember(conn.tenant, ana, A, (tx) => listLookupEntries(tx, id));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_lookup_draft_tool");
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
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `lt${A.slice(0, 8)}` });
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
      // The other brand's organic Instagram account, whose posts a lookup can name (ADR 0052).
      await tx.insert(connections).values({
        workspaceId: A,
        id: randomUUID(),
        brandId: other,
        provider: "instagram",
        externalAccountId: "17841400000000001",
        name: "Instagram",
      });
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: connection,
        date: "2026-03-10",
        campaignId: "c1",
        sourceTz: "UTC",
        currency: "USD",
        impressions: 1000,
        clicks: 10,
        spend: "100.50",
        runId: randomUUID(),
      });
      await saveAiSettings(tx, vault, A, {
        provider: "openai_compatible",
        model: "local-model",
        baseUrl: "http://localhost:11434/v1",
        key: "none",
        monthlyTokenLimit: null,
        updatedBy: ana,
      });
      // A lookup the brand has, with one value named, and a workspace lookup it inherits.
      named = await createLookup(
        tx,
        A,
        brand,
        { ...campaignNames, key: "named_campaigns", fallback: { kind: "raw" } },
        [{ key: "Brand Search", value: "Brand" }],
        ana,
      );
      await createLookup(
        tx,
        A,
        null,
        { ...campaignNames, key: "shared_campaigns", fallback: { kind: "raw" } },
        [],
        ana,
      );
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("drafts a new lookup for an owner, checks its names, and makes nothing", async () => {
    const s = asks([
      {
        call: {
          tool: "draft_lookup",
          input: {
            brand_id: brand,
            summary: "Names the brand's Google campaign.",
            ...campaignNames,
            entries: [{ key: "Generic Search", value: "Generic, 40% of spend" }],
          },
        },
      },
      { text: "A draft lookup is waiting for you below." },
    ]);
    const outcome = await ask(s.deps, question(ana));
    if (!outcome.ok) throw new Error(outcome.message);
    expect(s.tools[0]).toContain("draft_lookup");
    expect(outcome.drafts).toEqual([
      {
        id: expect.any(String),
        kind: "lookup",
        label: "Campaign names",
        summary: "Names the brand's Google campaign.",
        flagged: 1,
      },
    ]);
    const id = outcome.drafts[0]?.id ?? "";
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) => getAiDraft(tx, id, now()));
    expect(stored).toMatchObject({
      status: "open",
      kind: "lookup",
      payload: {
        mode: "new",
        lookup: { ...campaignNames, fallback: { kind: "raw" } },
        entries: [{ key: "Generic Search", value: "Generic, 40% of spend" }],
      },
      checks: { flagged: [{ field: "entries.0", text: "40%" }] },
    });
    // Ben can't see it, and the trial save was rolled back: no lookup was made.
    expect(
      await conn.tenant.withWorkspaceUser(A, ben, (tx) => getAiDraft(tx, id, now())),
    ).toBeNull();
    const keys = await withMember(conn.tenant, ana, A, (tx) => listLookups(tx, brand));
    expect(keys.map((l) => l.key)).toEqual(["named_campaigns"]);
  });

  it("offers no draft_lookup to a member, or in a read-only workspace", async () => {
    const member = asks([{ text: "Only owners and admins can change lookups." }]);
    await ask(member.deps, question(ben));
    expect(member.tools[0]).not.toContain("draft_lookup");
    const locked = asks([{ text: "This workspace is read only." }]);
    await ask(locked.deps, question(ana, { readOnly: true }));
    expect(locked.tools[0]).not.toContain("draft_lookup");
    expect(
      await draftLookup({ db: conn }, writer(ben), {
        brand_id: brand,
        summary: "x",
        lookup: "named_campaigns",
        entries: [{ key: "Generic Search", value: "Generic" }],
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
  });

  it("drafts names only for values with none, as Save lookup would save them", async () => {
    const names = (entries: { key: string; value: string }[], lookup = "named_campaigns") =>
      draftLookup({ db: conn }, writer(ana), {
        brand_id: brand,
        summary: "Names 1 campaign with no name yet",
        lookup,
        entries,
      });
    expect(await names([{ key: " brand search", value: "Branded" }])).toMatchObject({
      ok: false,
      error: { error: { code: "invalid_request", message: expect.stringMatching(/already has/) } },
    });
    const drafted = await names([{ key: "Generic Search", value: "Generic" }]);
    if (!drafted.ok) throw new Error(drafted.error.error.message);
    // For MCP, with no turn, every number in its text is flagged: here, the summary's.
    expect(drafted.result).toMatchObject({ key: "named_campaigns", named: 1, flagged: 1 });
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, drafted.result.draft_id),
    );
    expect(stored?.payload).toEqual({
      mode: "names",
      lookup_id: named,
      entries: [{ key: "Generic Search", value: "Generic" }],
    });
    // The lookup itself is as it was: its entry, and only its making in the log.
    expect(await entriesOf(named)).toEqual([{ key: "Brand Search", value: "Brand" }]);
    const log = await withMember(conn.tenant, ana, A, (tx) => listLookupChanges(tx, named));
    expect(log.map((c) => c.detail.action)).toEqual(["created"]);
    // A workspace lookup the brand inherits, and one it doesn't have.
    expect(await names([{ key: "x", value: "X" }], "shared_campaigns")).toMatchObject({
      ok: false,
      error: { error: { code: "invalid_request", message: expect.stringMatching(/workspace/) } },
    });
    expect(await names([{ key: "x", value: "X" }], "no_such_lookup")).toMatchObject({
      ok: false,
      error: { error: { code: "not_found" } },
    });
  });

  it("refuses a new lookup the card would refuse, and another brand for a scoped writer", async () => {
    const fresh = (over: Record<string, unknown>) =>
      draftLookup({ db: conn }, writer(ana), {
        brand_id: brand,
        summary: "x",
        ...campaignNames,
        entries: [{ key: "Generic Search", value: "Generic" }],
        ...over,
      });
    expect(await fresh({ key: "named_campaigns" })).toMatchObject({
      ok: false,
      error: { error: { code: "invalid_request", message: expect.stringMatching(/already/) } },
    });
    expect(await fresh({ source: "ga4", dimension: "web.event_name" })).toMatchObject({
      ok: false,
      error: {
        error: { code: "invalid_request", message: expect.stringMatching(/google-ads/) },
      },
    });
    expect(
      await draftLookup({ db: conn }, writer(ana), {
        brand_id: brand,
        summary: "x",
        ...campaignNames,
        entries: [
          { key: "a", value: "A" },
          { key: " A", value: "B" },
        ],
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "invalid_request" } } });
    expect(
      await draftLookup({ db: conn }, writer(ana, other), {
        brand_id: brand,
        summary: "x",
        ...campaignNames,
        entries: [{ key: "a", value: "A" }],
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
  });

  it("drafts post categories as a new lookup on post.id of the posts' source", async () => {
    const outcome = await draftLookup({ db: conn }, writer(ana, other), {
      brand_id: other,
      summary: "Posts sorted by what their captions are about.",
      key: "post_pillar",
      label: "Content pillar",
      source: "instagram",
      dimension: "post.id",
      fallback: { kind: "none" },
      entries: [
        { key: "18000000000000011", value: "Product" },
        { key: "18000000000000012", value: "Behind the scenes" },
      ],
    });
    expect(outcome).toMatchObject({ ok: true });
    // Nothing is made until a person accepts it.
    expect(
      (await withMember(conn.tenant, ana, A, (tx) => listLookups(tx, other))).map((l) => l.key),
    ).not.toContain("post_pillar");
  });

  it("drafts ad set categories as a new lookup on ad.ad_group of the ads' source (ADR 0053)", async () => {
    const outcome = await draftLookup({ db: conn }, writer(ana, brand), {
      brand_id: brand,
      summary: "Ad sets sorted by their creative, from their names.",
      key: "ad_set_creative",
      label: "Ad set creative",
      source: "google-ads",
      dimension: "ad.ad_group",
      fallback: { kind: "none" },
      entries: [
        { key: "Brand | Exact", value: "Static" },
        { key: "Video | Recipes", value: "Video" },
      ],
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(
      (await withMember(conn.tenant, ana, A, (tx) => listLookups(tx, brand))).map((l) => l.key),
    ).not.toContain("ad_set_creative");
  });
});
