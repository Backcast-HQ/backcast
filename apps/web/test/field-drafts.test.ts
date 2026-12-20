// Field drafts as the Fields page opens and accepts them (ADR 0037): the person's own open draft
// only, never another person's, workspace's or brand's; a change to a field that's since gone reads
// as gone, and one changed since is stale; accepting runs the field editor's save, marks the draft
// accepted with what it saved and whether it was changed, and refuses instead of overwriting.
import { randomUUID } from "node:crypto";
import type { FieldChangeDraft, NewFieldDraft } from "@backcast/core";
import {
  asPerson,
  brands,
  connect,
  createAiDraft,
  createField,
  deleteField,
  getAiDraft,
  listBrandFields,
  memberships,
  updateField,
  users,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptFieldChangeDraft,
  acceptNewFieldDraft,
  FIELD_CHANGED,
  FIELD_DRAFT_GONE,
  FIELD_GONE,
  flaggedTexts,
  loadFieldDraft,
  sameField,
} from "../lib/field-drafts.ts";

const channel: NewFieldDraft = {
  key: "channel",
  label: "Channel",
  rules: [
    {
      when: [{ field: "campaign_name", op: "contains", value: "brand" }],
      then: { value: "Brand search" },
    },
    { when: [{ field: "platform", op: "is", value: "meta" }], then: { value: "Paid social" } },
  ],
  fallback: { value: "Other" },
};

describe("flaggedTexts", () => {
  it("names the label, a rule's value and the fallback's by where the flag is", () => {
    expect(flaggedTexts(channel, [{ field: "label" }])).toEqual(["Channel"]);
    expect(flaggedTexts(channel, [{ field: "rules.1" }, { field: "fallback" }])).toEqual([
      "Paid social",
      "Other",
    ]);
    expect(flaggedTexts(channel, [{ field: "summary" }, { field: "rules.9" }])).toEqual([]);
  });
});

describe("sameField", () => {
  it("is the same whatever the keys' order, and changed for any part", () => {
    const reordered = JSON.parse(
      JSON.stringify({
        fallback: channel.fallback,
        rules: channel.rules,
        label: "Channel",
        key: "channel",
      }),
    ) as NewFieldDraft;
    expect(sameField(channel, reordered)).toBe(true);
    expect(sameField(channel, { ...channel, label: "Channels" })).toBe(false);
    expect(sameField(channel, { ...channel, fallback: null })).toBe(false);
    expect(sameField(channel, { ...channel, rules: channel.rules.slice(1) })).toBe(false);
  });
});

describe.runIf(adminUrl)("field drafts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const A = randomUUID();
  const B = randomUUID();
  const brand = randomUUID();
  const other = randomUUID();
  const brandB = randomUUID();
  const ana = randomUUID();
  const ben = randomUUID();

  const origin = {
    source: "assistant" as const,
    conversationId: null,
    provider: "openai_compatible",
    model: "test-model",
    promptVersion: "test",
  };
  const as = <T>(ws: string, userId: string, fn: Parameters<typeof withMember<T>>[3]) =>
    withMember(conn.tenant, userId, ws, fn);
  /** Stores a new-field draft for `userId` on `brandId`. */
  const draftNew = (ws: string, userId: string, brandId: string, payload: NewFieldDraft) =>
    as(ws, userId, (tx) =>
      asPerson(tx, userId, (p) =>
        createAiDraft(p, {
          workspaceId: ws,
          brandId,
          userId,
          kind: "field",
          payload,
          summary: "Sorts campaigns by channel",
          checks: { checked: 0, flagged: [] },
          origin,
        }),
      ),
    );
  /** Stores a change draft for `userId`, against the brand's field of that key as it stands. */
  const draftChange = (userId: string, payload: FieldChangeDraft) =>
    as(A, userId, async (tx) => {
      const field = (await listBrandFields(tx, brand)).find((f) => f.key === payload.key);
      if (!field) throw new Error("no such field");
      return asPerson(tx, userId, (p) =>
        createAiDraft(p, {
          workspaceId: A,
          brandId: brand,
          userId,
          kind: "field_change",
          payload,
          summary: "Catches the brand campaigns",
          checks: { checked: 0, flagged: [] },
          origin,
          subject: { id: field.id, seen: field.updatedAt },
        }),
      );
    });
  const load = (ws: string, userId: string, brandId: string, id: string) =>
    as(ws, userId, async (tx) =>
      loadFieldDraft(tx, userId, brandId, id, await listBrandFields(tx, brandId)),
    );
  const status = (userId: string, id: string) =>
    as(A, userId, (tx) => asPerson(tx, userId, (p) => getAiDraft(p, id)));
  const fieldOf = (key: string, brandId = brand) =>
    as(A, ana, async (tx) => (await listBrandFields(tx, brandId)).find((f) => f.key === key));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_field_drafts");
    conn = connect(db.appUrl, { max: 2 });
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, ids] of [
      [A, [brand, other]],
      [B, [brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `fd${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: ana, role: "owner" },
          { workspaceId: ws, userId: ben, role: "admin" },
        ]);
        for (const id of ids) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "Brand",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("opens the person's own open draft on its brand, and no one else's", async () => {
    const id = await draftNew(A, ana, brand, { ...channel, key: "channel_open" });
    expect(await load(A, ana, brand, id)).toMatchObject({
      id,
      kind: "field",
      summary: "Sorts campaigns by channel",
      by: "AI draft by test-model",
      draft: { key: "channel_open", label: "Channel" },
    });
    // Another person in the workspace, another brand, another workspace: gone.
    expect(await load(A, ben, brand, id)).toBe("gone");
    expect(await load(A, ana, other, id)).toBe("gone");
    expect(await load(B, ana, brandB, id)).toBe("gone");
  });

  it("accepts a new field as the person changed it, once, and only by its person", async () => {
    const id = await draftNew(A, ana, brand, { ...channel, key: "channel_new" });
    const edited = { ...channel, key: "channel_mine", label: "My channel" };
    expect(
      await as(A, ben, (tx) =>
        acceptNewFieldDraft(tx, { workspaceId: A, userId: ben }, brand, id, edited),
      ),
    ).toBe(FIELD_DRAFT_GONE);
    expect(
      await as(A, ana, (tx) =>
        acceptNewFieldDraft(tx, { workspaceId: A, userId: ana }, brand, id, edited),
      ),
    ).toBeNull();
    const made = await fieldOf("channel_mine");
    expect(made).toMatchObject({ label: "My channel", source: "brand" });
    expect(await fieldOf("channel_new")).toBeUndefined();
    expect(await status(ana, id)).toMatchObject({
      status: "accepted",
      resultId: made?.id,
      edited: true,
    });
    // Accepted once: a second try is refused and adds nothing.
    expect(
      await as(A, ana, (tx) =>
        acceptNewFieldDraft(tx, { workspaceId: A, userId: ana }, brand, id, {
          ...channel,
          key: "channel_again",
        }),
      ),
    ).toBe(FIELD_DRAFT_GONE);
    expect(await fieldOf("channel_again")).toBeUndefined();
  });

  it("refuses a new field whose key the brand already has, as New field does", async () => {
    await as(A, ana, (tx) => createField(tx, A, brand, { ...channel, key: "taken" }));
    const id = await draftNew(A, ana, brand, { ...channel, key: "taken" });
    expect(
      await as(A, ana, (tx) =>
        acceptNewFieldDraft(tx, { workspaceId: A, userId: ana }, brand, id, {
          ...channel,
          key: "taken",
        }),
      ),
    ).toBe("There's already a field with the key taken. Pick another.");
    expect((await status(ana, id))?.status).toBe("open");
  });

  it("accepts a change on the field as it stands, as drafted", async () => {
    await as(A, ana, (tx) => createField(tx, A, brand, { ...channel, key: "funnel" }));
    const drafted = { ...channel, key: "funnel", fallback: { value: "Prospecting" } };
    const id = await draftChange(ana, drafted);
    expect(await load(A, ana, brand, id)).toMatchObject({
      kind: "field_change",
      stale: false,
      current: { key: "funnel", fallback: { value: "Other" } },
    });
    const { key: _key, ...definition } = drafted;
    expect(
      await as(A, ana, (tx) =>
        acceptFieldChangeDraft(tx, { workspaceId: A, userId: ana }, brand, id, definition),
      ),
    ).toBeNull();
    const saved = await fieldOf("funnel");
    expect(saved?.fallback).toEqual({ value: "Prospecting" });
    expect(await status(ana, id)).toMatchObject({
      status: "accepted",
      resultId: saved?.id,
      edited: false,
    });
  });

  it("copies a workspace field for the brand, never changing the workspace's", async () => {
    await as(A, ana, (tx) => createField(tx, A, null, { ...channel, key: "region" }));
    const id = await draftChange(ana, { ...channel, key: "region", label: "Region (brand)" });
    const { key: _key, ...definition } = { ...channel, label: "Region (brand)" };
    expect(
      await as(A, ana, (tx) =>
        acceptFieldChangeDraft(tx, { workspaceId: A, userId: ana }, brand, id, definition),
      ),
    ).toBeNull();
    expect(await fieldOf("region")).toMatchObject({
      label: "Region (brand)",
      source: "brand",
      overridesTemplate: true,
    });
    expect(await fieldOf("region", other)).toMatchObject({ label: "Channel", source: "template" });
  });

  it("says a field changed or removed since the draft was made, and overwrites nothing", async () => {
    await as(A, ana, (tx) => createField(tx, A, brand, { ...channel, key: "stage" }));
    const id = await draftChange(ana, { ...channel, key: "stage", label: "Stage (AI)" });
    const before = await fieldOf("stage");
    // Someone saves the field after the draft was made.
    await new Promise((r) => setTimeout(r, 5));
    await as(A, ben, (tx) =>
      updateField(tx, before?.id ?? "", { ...channel, label: "Stage (Ben)" }),
    );
    expect(await load(A, ana, brand, id)).toMatchObject({ kind: "field_change", stale: true });
    const { key: _key, ...definition } = { ...channel, label: "Stage (AI)" };
    const accept = () =>
      as(A, ana, (tx) =>
        acceptFieldChangeDraft(tx, { workspaceId: A, userId: ana }, brand, id, definition),
      );
    expect(await accept()).toBe(FIELD_CHANGED);
    expect((await fieldOf("stage"))?.label).toBe("Stage (Ben)");
    expect((await status(ana, id))?.status).toBe("open");
    // Then it's removed: the draft reads as gone, and accepting says so.
    await as(A, ben, (tx) => deleteField(tx, before?.id ?? ""));
    expect(await load(A, ana, brand, id)).toBe("gone");
    expect(await accept()).toBe(FIELD_GONE);
    expect(await fieldOf("stage")).toBeUndefined();
  });
});
