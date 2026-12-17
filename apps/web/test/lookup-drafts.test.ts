// Lookup drafts as the Fields page opens them (ADR 0037): the person's own open draft only, never
// another person's, workspace's or brand's, nor names for a lookup that's gone or archived; the
// drafted names added after the lookup's own, never over a name someone gave since; and the
// numbers the check flagged mapped to the names they're in.
import { randomUUID } from "node:crypto";
import type { LookupDraft } from "@backcast/core";
import {
  asPerson,
  brands,
  connect,
  createAiDraft,
  createLookup,
  memberships,
  setLookupArchived,
  users,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  flaggedNames,
  loadLookupDraft,
  lookupDraftProps,
  sameLookupState,
  withDraftedNames,
  type LookupDraftView,
} from "../lib/lookup-drafts.ts";
import type { LookupView } from "../lib/lookups.ts";
import type { LookupsData } from "../lib/lookups-data.ts";

const lookupInput = {
  key: "form_name",
  label: "Form name",
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" as const },
};

describe("withDraftedNames", () => {
  it("adds drafted names after the lookup's own, keeping a name given since", () => {
    const current = [{ key: "frm_1", value: "Contact" }];
    const drafted = [
      { key: "FRM_1 ", value: "Contact us" },
      { key: "frm_2", value: "Quote" },
    ];
    expect(withDraftedNames(current, drafted)).toEqual({
      entries: [
        { key: "frm_1", value: "Contact" },
        { key: "frm_2", value: "Quote" },
      ],
      added: [{ key: "frm_2", value: "Quote" }],
      namedSince: 1,
    });
  });
});

describe("flaggedNames", () => {
  it("maps each flag on entries.<i> to that value's name, ignoring others", () => {
    const drafted = [
      { key: "frm_1", value: "Contact" },
      { key: "FRM_2", value: "Spring 40% off" },
    ];
    const flags = [
      { field: "summary", text: "3", start: 0, end: 1 },
      { field: "entries.1", text: "40%", start: 7, end: 10 },
      { field: "entries.9", text: "9", start: 0, end: 1 },
    ];
    expect([...flaggedNames(drafted, flags)]).toEqual([["frm_2", "Spring 40% off"]]);
  });
});

describe("sameLookupState", () => {
  const a = {
    label: "Form",
    fallback: { kind: "raw" as const },
    entries: [{ key: "a", value: "A" }],
  };
  it("ignores the order of entries, and nothing else", () => {
    const two = [
      { key: "a", value: "A" },
      { key: "b", value: "B" },
    ];
    expect(sameLookupState({ ...a, entries: two }, { ...a, entries: [...two].reverse() })).toBe(
      true,
    );
    expect(sameLookupState(a, { ...a, label: "Forms" })).toBe(false);
    expect(sameLookupState(a, { ...a, fallback: { kind: "none" } })).toBe(false);
    expect(sameLookupState(a, { ...a, entries: [{ key: "a", value: "B" }] })).toBe(false);
  });
});

describe("lookupDraftProps", () => {
  const view = (draft: LookupDraft): LookupDraftView => ({
    id: randomUUID(),
    draft,
    summary: "Names 2 forms",
    by: "AI draft by test-model",
    flags: [
      { field: "summary", text: "2", start: 6, end: 7 },
      { field: "label", text: "1", start: 0, end: 1 },
    ],
  });
  const saved = {
    id: randomUUID(),
    key: "form_name",
    label: "Form name",
    entries: [{ key: "frm_1", value: "Contact" }],
    archived: false,
    template: false,
  } as LookupView;
  const data: LookupsData = {
    lookups: [saved],
    sources: [
      {
        source: "ga4",
        name: "Google Analytics 4",
        dimensions: [{ key: "web.event_name", label: "Event name" }],
      },
    ],
  };
  const at = { at: "2026-03-20T12:00:00.000Z", text: "Mar 20" };

  it("opens a new lookup as a card of its own, named as the page names its source", () => {
    const props = lookupDraftProps(
      view({
        mode: "new",
        lookup: lookupInput,
        entries: [{ key: "generate_lead", value: "Lead" }],
      }),
      data,
      at,
    );
    if (props === "gone") throw new Error("gone");
    expect(props.mode).toBe("new");
    expect(props.lookup).toMatchObject({
      key: "form_name",
      sourceName: "Google Analytics 4",
      dimensionLabel: "Event name",
      template: false,
    });
    expect(props.added).toEqual(["generate_lead"]);
    expect(props.labelFlagged).toBe(true);
    expect(props.summaryFlags).toEqual([{ start: 6, end: 7 }]);
    expect(props.flagged).toBe(2);
  });

  it("adds names to the lookup they're for, and is gone when it isn't on the page", () => {
    const names = (id: string) =>
      lookupDraftProps(
        view({ mode: "names", lookup_id: id, entries: [{ key: "frm_2", value: "Quote" }] }),
        data,
        at,
      );
    const props = names(saved.id);
    if (props === "gone") throw new Error("gone");
    expect(props.lookup.id).toBe(saved.id);
    expect(props.entries).toEqual([...saved.entries, { key: "frm_2", value: "Quote" }]);
    expect(props.labelFlagged).toBe(false);
    expect(names(randomUUID())).toBe("gone");
    const archived = { ...data, lookups: [{ ...saved, archived: true }] };
    expect(
      lookupDraftProps(
        view({ mode: "names", lookup_id: saved.id, entries: [{ key: "x", value: "X" }] }),
        archived,
        at,
      ),
    ).toBe("gone");
  });
});

describe.runIf(adminUrl)("loadLookupDraft", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const A = randomUUID();
  const B = randomUUID();
  const brand = randomUUID();
  const other = randomUUID();
  const brandB = randomUUID();
  const ana = randomUUID();
  const ben = randomUUID();
  let lookupId = "";

  /** Stores a draft for `userId` on `brandId` in workspace `ws`. */
  const draft = (ws: string, userId: string, brandId: string, payload: LookupDraft) =>
    withMember(conn.tenant, userId, ws, (tx) =>
      asPerson(tx, userId, (p) =>
        createAiDraft(p, {
          workspaceId: ws,
          brandId,
          userId,
          kind: "lookup",
          payload,
          summary: "Names the forms",
          checks: { checked: 0, flagged: [] },
          origin: { source: "mcp", apiKeyId: "bk_test", clientName: null },
        }),
      ),
    );
  const load = (ws: string, userId: string, brandId: string, id: string) =>
    withMember(conn.tenant, userId, ws, (tx) => loadLookupDraft(tx, userId, brandId, id));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_lookup_drafts");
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
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `ld${ws.slice(0, 8)}` });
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
    lookupId = await withMember(conn.tenant, ana, A, (tx) =>
      createLookup(tx, A, brand, lookupInput, [{ key: "frm_1", value: "Contact" }], ana),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("opens the person's own open draft on its brand, and no one else's", async () => {
    const id = await draft(A, ana, brand, {
      mode: "names",
      lookup_id: lookupId,
      entries: [{ key: "frm_2", value: "Quote" }],
    });
    const view = await load(A, ana, brand, id);
    expect(view).toMatchObject({
      id,
      summary: "Names the forms",
      by: "AI draft from an MCP client",
    });
    // Another person in the workspace, another brand, another workspace: gone.
    expect(await load(A, ben, brand, id)).toBe("gone");
    expect(await load(A, ana, other, id)).toBe("gone");
    expect(await load(B, ana, brandB, id)).toBe("gone");
  });

  it("is gone for a draft of another kind, or names for an archived lookup", async () => {
    const id = await draft(A, ana, brand, {
      mode: "names",
      lookup_id: lookupId,
      entries: [{ key: "frm_3", value: "Sign up" }],
    });
    await withMember(conn.tenant, ana, A, (tx) => setLookupArchived(tx, lookupId, true, ana));
    expect(await load(A, ana, brand, id)).toBe("gone");
    await withMember(conn.tenant, ana, A, (tx) => setLookupArchived(tx, lookupId, false, ana));
    expect(await load(A, ana, brand, id)).not.toBe("gone");
    const fresh = await draft(A, ana, brand, {
      mode: "new",
      lookup: { ...lookupInput, key: "event_name" },
      entries: [],
    });
    expect(await load(A, ana, brand, fresh)).toMatchObject({ draft: { mode: "new" } });
  });
});
