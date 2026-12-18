// draft_target (ADR 0011, 0037), in process against a fake model: only an owner or admin gets the
// tool, a draft is checked by Add target's own save in a savepoint that's rolled back, nothing but
// the draft is stored, it's internal unless it says shared, its summary is checked for numbers, and
// it's the person's alone.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import {
  brands,
  connect,
  envMasterKeyring,
  getAiDraft,
  memberships,
  saveAiSettings,
  users,
  Vault,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget, listTargets, updateEngagement } from "@backcast/goals";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { draftTarget, type DraftWriter } from "../lib/ai-drafts.ts";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const brand = randomUUID();
const other = randomUUID();
const ana = randomUUID(); // owner
const ben = randomUUID(); // member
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

describe.runIf(adminUrl)("draft_target", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  let engagement = "";
  let archived = "";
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
    question: "Set a spend ceiling on Meta",
    ...over,
  });
  const input = (over: Record<string, unknown> = {}) => ({
    brand_id: brand,
    summary: "A ceiling on Meta's spend.",
    engagement_id: engagement,
    reads: "brand" as const,
    metric: "spend@meta-ads",
    rule: "stay_below" as const,
    period: "month" as const,
    value: "9000",
    valid_from: "2026-04-01",
    visibility: "internal" as const,
    primary: false,
    ...over,
  });
  const targetsNow = () =>
    withMember(conn.tenant, ana, A, (tx) =>
      listTargets(tx, brand, { reader: "internal", day: "2026-04-01", engagementId: engagement }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_target_draft_tool");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      } as unknown as NodeJS.ProcessEnv),
    );
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `tt${A.slice(0, 8)}` });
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
      await saveAiSettings(tx, vault, A, {
        provider: "openai_compatible",
        model: "local-model",
        baseUrl: "http://localhost:11434/v1",
        key: "none",
        monthlyTokenLimit: null,
        updatedBy: ana,
      });
    });
    engagement = await withMember(conn.tenant, ana, A, (tx) =>
      createEngagement(tx, { workspaceId: A, brandId: brand, name: "Spring" }),
    );
    archived = await withMember(conn.tenant, ana, A, async (tx) => {
      const id = await createEngagement(tx, { workspaceId: A, brandId: brand, name: "Old" });
      await updateEngagement(tx, brand, id, { status: "archived" });
      return id;
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("drafts an internal target for an owner, checks its summary, and adds nothing", async () => {
    const s = asks([
      {
        call: {
          tool: "draft_target",
          input: {
            brand_id: brand,
            summary: "Keeps Meta's spend under 9000 a month.",
            engagement_id: engagement,
            metric: "spend@meta-ads",
            rule: "stay_below",
            period: "month",
            value: "9000",
            valid_from: "2026-04-01",
          },
        },
      },
      { text: "A draft target is waiting for you below." },
    ]);
    const outcome = await ask(s.deps, question(ana));
    if (!outcome.ok) throw new Error(outcome.message);
    expect(s.tools[0]).toContain("draft_target");
    expect(outcome.drafts).toEqual([
      {
        id: expect.any(String),
        kind: "target",
        label: expect.stringMatching(/^Stay below \$9,000 spend/),
        summary: "Keeps Meta's spend under 9000 a month.",
        flagged: 1,
        engagementId: engagement,
      },
    ]);
    const id = outcome.drafts[0]?.id ?? "";
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) => getAiDraft(tx, id, now()));
    expect(stored).toMatchObject({
      status: "open",
      kind: "target",
      payload: {
        engagement_id: engagement,
        reads: "brand",
        metric_key: "spend@meta-ads",
        rule: "stay_below",
        period: "month",
        value: "9000",
        valid_from: "2026-04-01",
        visibility: "internal",
        primary: false,
      },
      checks: { flagged: [{ field: "summary", text: "9000" }] },
    });
    // Ben can't see it, and the trial save was rolled back: no target was added.
    expect(
      await conn.tenant.withWorkspaceUser(A, ben, (tx) => getAiDraft(tx, id, now())),
    ).toBeNull();
    expect(await targetsNow()).toEqual([]);
  });

  it("offers no draft_target to a member, or in a read-only workspace", async () => {
    const member = asks([{ text: "Only owners and admins can set targets." }]);
    await ask(member.deps, question(ben));
    expect(member.tools[0]).not.toContain("draft_target");
    const locked = asks([{ text: "This workspace is read only." }]);
    await ask(locked.deps, question(ana, { readOnly: true }));
    expect(locked.tools[0]).not.toContain("draft_target");
    expect(await draftTarget({ db: conn }, writer(ben), input())).toMatchObject({
      ok: false,
      error: { error: { code: "forbidden" } },
    });
  });

  it("keeps a shared draft shared, for the person to confirm", async () => {
    const drafted = await draftTarget(
      { db: conn },
      writer(ana),
      input({ visibility: "shared", primary: true, metric: "revenue@shopify", rule: "reach" }),
    );
    if (!drafted.ok) throw new Error(drafted.error.error.message);
    expect(drafted.result.visibility).toBe("shared");
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, drafted.result.draft_id),
    );
    expect(stored?.payload).toMatchObject({ visibility: "shared", primary: true });
    expect(await targetsNow()).toEqual([]);
  });

  it("refuses what Add target would refuse, and another brand for a scoped writer", async () => {
    const refused = async (over: Record<string, unknown>, code: string, message?: RegExp) =>
      expect(await draftTarget({ db: conn }, writer(ana), input(over))).toMatchObject({
        ok: false,
        error: { error: { code, ...(message ? { message: expect.stringMatching(message) } : {}) } },
      });
    // A bare key adds every source the brand has (ADR 0042), and one the catalog doesn't have.
    await refused({ metric: "spend" }, "invalid_request", /one source/);
    await refused({ metric: "nonsense@meta-ads" }, "invalid_request");
    // A custom metric the brand doesn't have.
    await refused({ metric: "metric.no_such" }, "invalid_request", /from the list/);
    await refused({ engagement_id: randomUUID() }, "not_found", /list_engagements/);
    await refused({ engagement_id: archived }, "invalid_request", /archived/);
    // One target per metric and period: a second on the same metric is refused.
    await withMember(conn.tenant, ana, A, (tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: engagement,
        metricKey: "clicks@meta-ads",
        rule: "reach",
        period: "month",
        value: "100",
        validFrom: "2026-04-01",
      }),
    );
    await refused({ metric: "clicks@meta-ads", rule: "reach" }, "invalid_request", /already/);
    expect(await draftTarget({ db: conn }, writer(ana, other), input())).toMatchObject({
      ok: false,
      error: { error: { code: "forbidden" } },
    });
  });
});
