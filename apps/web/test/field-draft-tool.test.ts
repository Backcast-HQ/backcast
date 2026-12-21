// draft_field and draft_field_change (ADR 0037), in process against a fake model: only an owner or
// admin gets the tools, never in a read-only workspace; a draft is checked by the field editor's own
// save in a savepoint that's rolled back, so nothing but the draft is stored; a change keeps the
// field it was drafted against, adds or replaces rules and never removes one, and leaves a
// workspace field alone; the model's new words are checked for numbers; and the card opens on the
// Fields tab. Names and ids are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import type { FieldRule } from "@backcast/core";
import {
  brands,
  connect,
  createField,
  envMasterKeyring,
  getAiDraft,
  listBrandFields,
  memberships,
  saveAiSettings,
  users,
  Vault,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { draftField, draftFieldChange, type DraftWriter } from "../lib/ai-drafts.ts";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";
import { draftHref, toolWords } from "../lib/assistant/chat.ts";
import { applyFieldChange, fieldDraftTexts } from "../lib/field-drafts.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const brand = randomUUID();
const other = randomUUID();
const ana = randomUUID(); // owner
const ben = randomUUID(); // member
const now = () => new Date("2026-03-20T12:00:00Z");

const rule = (value: string, then: string): FieldRule => ({
  when: [{ field: "campaign_name", op: "contains", value }],
  then: { value: then },
});
const channel = {
  label: "Channel",
  rules: [rule("brand", "Brand search"), rule("prospecting", "Paid social")],
  fallback: { value: "Other" },
};

describe("applyFieldChange", () => {
  it("replaces rules by place and adds rules before a place or after the last, removing none", () => {
    const changed = applyFieldChange(channel, {
      replace_rules: [{ rule: 2, with: rule("pmax", "Shopping") }],
      add_rules: [{ rule: rule("tiktok", "Short video"), before: 1 }, { rule: rule("x", "X") }],
    });
    expect(changed).toEqual({
      label: "Channel",
      rules: [
        rule("tiktok", "Short video"),
        rule("brand", "Brand search"),
        rule("pmax", "Shopping"),
        rule("x", "X"),
      ],
      fallback: { value: "Other" },
    });
  });

  it("sets a new label or fallback, and says when a place isn't in the list", () => {
    expect(
      applyFieldChange(channel, { label: "Channels", fallback: { value: "Unsorted" } }),
    ).toEqual({ ...channel, label: "Channels", fallback: { value: "Unsorted" } });
    expect(
      applyFieldChange(channel, { replace_rules: [{ rule: 3, with: rule("a", "b") }] }),
    ).toEqual({ problem: "The field has 2 rules, so there's no rule 3." });
    expect(applyFieldChange(channel, { add_rules: [{ rule: rule("a", "b"), before: 5 }] })).toEqual(
      {
        problem: "The field has 2 rules, so there's no rule 5.",
      },
    );
  });
});

describe("fieldDraftTexts", () => {
  it("checks a new field's name and every value it answers", () => {
    expect(fieldDraftTexts(channel)).toEqual([
      { field: "label", text: "Channel" },
      { field: "rules.0", text: "Brand search" },
      { field: "rules.1", text: "Paid social" },
      { field: "fallback", text: "Other" },
    ]);
  });

  it("checks only what a change adds: the team's own name and values aren't the model's words", () => {
    const changed = { ...channel, rules: [...channel.rules, rule("q4", "Q4 2026 sale")] };
    expect(fieldDraftTexts(changed, channel)).toEqual([{ field: "rules.2", text: "Q4 2026 sale" }]);
  });
});

describe("draft tool words", () => {
  it("names each field tool while it runs, and opens its card on the Fields tab", () => {
    expect(toolWords("draft_field")).toBe("Drafting a field");
    expect(toolWords("draft_field_change")).toBe("Drafting a change to a field");
    expect(draftHref("/w/x/b/b1/fields", { id: "d1", kind: "field_change" })).toBe(
      "/w/x/b/b1/fields?draft=d1#field-draft",
    );
  });
});

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};
type Step = { call?: { tool: string; input: unknown }; text?: string };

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

describe.runIf(adminUrl)("draft_field and draft_field_change", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const writer = (userId = ana, brandId: string | null = brand): DraftWriter => ({
    workspaceId: A,
    userId,
    brandId,
    origin: { source: "mcp", apiKeyId: "bk_test", clientName: null },
  });
  const fields = (brandId = brand) =>
    withMember(conn.tenant, ana, A, (tx) => listBrandFields(tx, brandId));
  const asking = (userId: string, question: string, opts: { readOnly?: boolean } = {}) => ({
    workspaceId: A,
    userId,
    brandId: brand,
    conversationId: null,
    question,
    ...opts,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_field_draft_tool");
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
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `fdt${A.slice(0, 8)}` });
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
    await withMember(conn.tenant, ana, A, async (tx) => {
      await createField(tx, A, brand, { key: "channel", ...channel });
      // A workspace field every brand inherits.
      await createField(tx, A, null, { key: "region", ...channel, label: "Region" });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("drafts a new field for an owner, checks its numbers, and adds nothing", async () => {
    const s = scripted([
      {
        call: {
          tool: "draft_field",
          input: {
            brand_id: brand,
            summary: "Sorts campaigns by funnel stage.",
            key: "funnel",
            label: "Funnel stage",
            rules: [
              rule("prospecting", "Prospecting, 40% of spend"),
              rule("retargeting", "Retargeting"),
            ],
          },
        },
      },
      { text: "A draft field is waiting for you below." },
    ]);
    const deps: AskDeps = { db: conn, vault, now, model: () => s.model };
    const outcome = await ask(deps, asking(ana, "Make me a funnel stage field"));
    if (!outcome.ok) throw new Error(outcome.message);
    expect(s.tools[0]).toContain("draft_field");
    expect(s.tools[0]).toContain("draft_field_change");
    expect(outcome.drafts).toEqual([
      {
        id: expect.any(String),
        kind: "field",
        label: "Funnel stage",
        summary: "Sorts campaigns by funnel stage.",
        flagged: 1,
      },
    ]);
    const id = outcome.drafts[0]?.id ?? "";
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) => getAiDraft(tx, id, now()));
    expect(stored).toMatchObject({
      status: "open",
      kind: "field",
      payload: { key: "funnel", label: "Funnel stage", fallback: null },
      checks: { flagged: [{ field: "rules.0", text: "40%" }] },
      subjectId: null,
    });
    // The trial save was rolled back: no field was added.
    expect((await fields()).map((f) => f.key)).toEqual(["channel", "region"]);
  });

  it("drafts a change against the field as it stands, and changes nothing", async () => {
    const outcome = await draftFieldChange({ db: conn, now }, writer(), {
      brand_id: brand,
      summary: "Catches the shopping campaigns.",
      field: "channel",
      add_rules: [{ rule: rule("pmax", "Shopping"), before: 2 }],
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.error));
    expect(outcome.result).toMatchObject({ key: "channel", label: "Channel", rules: 3 });
    const current = (await fields()).find((f) => f.key === "channel");
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, outcome.result.draft_id, now()),
    );
    expect(stored).toMatchObject({
      kind: "field_change",
      subjectId: current?.id,
      subjectSeen: current?.updatedAt,
      payload: {
        key: "channel",
        rules: [rule("brand", "Brand search"), rule("pmax", "Shopping"), channel.rules[1]],
      },
    });
    // The new value is checked; the field's own values aren't.
    expect(stored?.checks.checked).toBe(0);
    expect(current?.rules).toHaveLength(2);
  });

  it("drafts a change to a workspace field as the brand's own copy, leaving the workspace's", async () => {
    const outcome = await draftFieldChange({ db: conn, now }, writer(), {
      brand_id: brand,
      summary: "Renames the region.",
      field: "region",
      label: "Sales region",
    });
    expect(outcome.ok).toBe(true);
    expect((await fields()).find((f) => f.key === "region")).toMatchObject({
      label: "Region",
      source: "template",
    });
  });

  it("refuses what the field editor would refuse, in its words", async () => {
    const base = { brand_id: brand, summary: "s", label: "L", fallback: null };
    expect(
      await draftField({ db: conn }, writer(), { ...base, key: "channel", rules: channel.rules }),
    ).toMatchObject({ ok: false, error: { error: { code: "invalid_request" } } });
    const missing = await draftField({ db: conn }, writer(), {
      ...base,
      key: "reads_missing",
      rules: [{ when: [{ field: "nowhere", op: "is", value: "x" }], then: { value: "y" } }],
    });
    expect(missing).toMatchObject({
      ok: false,
      error: {
        error: {
          code: "invalid_request",
          message: "reads_missing reads nowhere, which doesn't exist",
        },
      },
    });
    expect(
      await draftFieldChange({ db: conn }, writer(), {
        brand_id: brand,
        summary: "s",
        field: "nothing",
        label: "x",
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "not_found" } } });
    expect(
      await draftFieldChange({ db: conn }, writer(), {
        brand_id: brand,
        summary: "s",
        field: "channel",
        label: "Channel",
      }),
    ).toMatchObject({
      ok: false,
      error: { error: { message: "That's the field as it is: there's nothing to change." } },
    });
    expect(
      await draftFieldChange({ db: conn }, writer(), {
        brand_id: brand,
        summary: "s",
        field: "channel",
        replace_rules: [{ rule: 9, with: rule("a", "b") }],
      }),
    ).toMatchObject({
      ok: false,
      error: { error: { message: "The field has 2 rules, so there's no rule 9." } },
    });
  });

  it("offers no field tools to a member or in a read-only workspace, and refuses them for one", async () => {
    const member = scripted([{ text: "Only owners and admins can change fields." }]);
    await ask({ db: conn, vault, now, model: () => member.model }, asking(ben, "Add a field"));
    expect(member.tools[0]).not.toContain("draft_field");
    const locked = scripted([{ text: "This workspace is read only." }]);
    await ask(
      { db: conn, vault, now, model: () => locked.model },
      asking(ana, "Add a field", { readOnly: true }),
    );
    expect(locked.tools[0]).not.toContain("draft_field_change");
    expect(
      await draftFieldChange({ db: conn }, writer(ben), {
        brand_id: brand,
        summary: "s",
        field: "channel",
        label: "x",
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
    expect(
      await draftField({ db: conn }, writer(ana, other), {
        brand_id: brand,
        summary: "s",
        key: "elsewhere",
        label: "x",
        rules: channel.rules,
        fallback: null,
      }),
    ).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
  });
});
