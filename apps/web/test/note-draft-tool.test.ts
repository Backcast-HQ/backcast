// draft_note (ADR 0053), in process against a fake model: an owner gets the tool, a draft is checked
// by the Notes list's own save in a savepoint that's rolled back, nothing but the draft is stored,
// it's internal unless it says shared, its text is checked for numbers, and it opens on the brand's
// Notes page. Text and ids are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import {
  brands,
  connect,
  envMasterKeyring,
  getAiDraft,
  listBrandNotes,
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
import { draftNote, type DraftWriter } from "../lib/ai-drafts.ts";
import { ask, type AskDeps } from "../lib/assistant/ask.ts";
import { draftHref } from "../lib/assistant/chat.ts";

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

describe.runIf(adminUrl)("draft_note", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const writer = (brandId: string | null = brand, userId = ana): DraftWriter => ({
    workspaceId: A,
    userId,
    brandId,
    origin: { source: "mcp", apiKeyId: "bk_test", clientName: null },
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_note_draft_tool");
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
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `nd${A.slice(0, 8)}` });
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
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("drafts an internal note for an owner, checks its numbers, and adds nothing", async () => {
    const s = scripted([
      {
        call: {
          tool: "draft_note",
          input: {
            brand_id: brand,
            summary: "You said the site moved that day.",
            date: "2026-03-12",
            text: "Site migration, 40 pages redirected",
          },
        },
      },
      { text: "A draft note is waiting for you below." },
    ]);
    const deps: AskDeps = { db: conn, vault, now, model: () => s.model };
    const outcome = await ask(deps, {
      workspaceId: A,
      userId: ana,
      brandId: brand,
      conversationId: null,
      question: "Note that we migrated the site on the 12th",
    });
    if (!outcome.ok) throw new Error(outcome.message);
    expect(s.tools[0]).toContain("draft_note");
    expect(outcome.drafts).toEqual([
      {
        id: expect.any(String),
        kind: "note",
        label: "Site migration, 40 pages redirected",
        summary: "You said the site moved that day.",
        flagged: 1,
      },
    ]);
    const id = outcome.drafts[0]?.id ?? "";
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) => getAiDraft(tx, id, now()));
    expect(stored?.payload).toEqual({
      date: "2026-03-12",
      through: null,
      text: "Site migration, 40 pages redirected",
      shared: false,
    });
    expect(await withMember(conn.tenant, ana, A, (tx) => listBrandNotes(tx, brand))).toEqual([]);
    expect(draftHref(`/w/x/b/${brand}/fields`, { id, kind: "note" })).toBe(
      `/w/x/b/${brand}/notes?draft=${id}#note-draft`,
    );
  });

  it("refuses what the Notes list would, and another brand for a brand-scoped key", async () => {
    const base = { brand_id: brand, summary: "s", date: "2026-03-12", shared: false };
    const bad = await draftNote({ db: conn, now }, writer(), {
      ...base,
      text: "Sale",
      through: "2026-03-01",
    });
    expect(bad).toMatchObject({ ok: false, error: { error: { code: "invalid_request" } } });
    const elsewhere = await draftNote({ db: conn, now }, writer(other), { ...base, text: "Sale" });
    expect(elsewhere).toMatchObject({ ok: false, error: { error: { code: "forbidden" } } });
  });

  it("refuses a shared draft for a member, who can't share a note, and takes an internal one", async () => {
    const input = { brand_id: brand, summary: "s", date: "2026-03-12", text: "Sale" };
    const asMember = writer(brand, ben);
    expect(await draftNote({ db: conn, now }, asMember, { ...input, shared: true })).toMatchObject({
      ok: false,
      error: { error: { code: "invalid_request" } },
    });
    expect(await draftNote({ db: conn, now }, asMember, { ...input, shared: false })).toMatchObject(
      { ok: true, result: { shared: false } },
    );
  });
});
