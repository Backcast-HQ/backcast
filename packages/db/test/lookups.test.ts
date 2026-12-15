// Lookup tables (ADR 0043, step 3): names for one source's dimension's values, saved whole with
// only changed rows written, one change row a save, the limits, the field namespace, archive
// before delete, templates, and one workspace never seeing or changing another's.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LookupEntry, LookupInput } from "@backcast/core";
import {
  brands,
  connect,
  createField,
  createLookup,
  deleteLookup,
  FieldRuleError,
  getLookup,
  listBrandLookups,
  listEntriesOf,
  listLookupChanges,
  listLookupEntries,
  listLookups,
  LookupError,
  lookupEntries,
  memberships,
  reports,
  reportsReadingKey,
  resetLookup,
  setLookupArchived,
  updateLookup,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

const forms: LookupInput = {
  key: "form_name",
  label: "Form name",
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" },
};
const entries: LookupEntry[] = [
  { key: "frm_1", value: "Contact" },
  { key: "frm_2", value: "Quote" },
];

describe.runIf(adminUrl)("lookup tables", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) =>
        e instanceof LookupError || e instanceof FieldRuleError ? e.message : Promise.reject(e),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_lookups");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email] of [
      [userA, "lookup-a@example.com"],
      [userB, "lookup-b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, brand, user] of [
      [A, "alpha", brandA, userA],
      [B, "bravo", brandB, userB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("makes a lookup with its entries, trimmed, and logs it as made", async () => {
    const id = await inA((tx) =>
      createLookup(tx, A, brandA, forms, [...entries, { key: " frm_3 ", value: "Demo " }], userA),
    );
    expect(await inA((tx) => getLookup(tx, id))).toMatchObject({
      brandId: brandA,
      key: "form_name",
      source: "ga4",
      dimension: "web.event_name",
      fallback: { kind: "raw" },
      createdBy: userA,
      archivedAt: null,
    });
    expect(await inA((tx) => listLookupEntries(tx, id))).toEqual([
      ...entries,
      { key: "frm_3", value: "Demo" },
    ]);
    const changes = await inA((tx) => listLookupChanges(tx, id));
    expect(changes.map((c) => c.detail)).toEqual([
      { action: "created", lookup: forms, counts: { added: 3, renamed: 0, removed: 0 } },
    ]);
  });

  it("refuses a key listed twice ignoring case, blanks, and a key a field or lookup has", async () => {
    expect(
      await refused(
        inA((tx) =>
          createLookup(
            tx,
            A,
            brandA,
            { ...forms, key: "dupes" },
            [
              { key: "A", value: "x" },
              { key: "a ", value: "y" },
            ],
            userA,
          ),
        ),
      ),
    ).toMatch(/listed twice/);
    expect(
      await refused(
        inA((tx) =>
          createLookup(
            tx,
            A,
            brandA,
            { ...forms, key: "blank" },
            [{ key: " ", value: "x" }],
            userA,
          ),
        ),
      ),
    ).toMatch(/blank/);
    expect(await refused(inA((tx) => createLookup(tx, A, brandA, forms, [], userA)))).toMatch(
      /already a lookup called form_name/,
    );
    // A lookup is a field: the namespace is one, either way round.
    await inA((tx) =>
      createField(tx, A, brandA, { key: "channel", label: "Channel", rules: [], fallback: null }),
    );
    expect(
      await refused(
        inA((tx) => createLookup(tx, A, brandA, { ...forms, key: "channel" }, [], userA)),
      ),
    ).toMatch(/already a field called channel/);
    expect(
      await refused(
        inA((tx) =>
          createField(tx, A, brandA, { key: "form_name", label: "F", rules: [], fallback: null }),
        ),
      ),
    ).toMatch(/already a lookup called form_name/);
    // Never platform or connection, which Backcast names itself.
    expect(
      await refused(
        inA((tx) =>
          createLookup(
            tx,
            A,
            brandA,
            { ...forms, key: "p", dimension: "platform" } as unknown as LookupInput,
            [],
            userA,
          ),
        ),
      ),
    ).toMatch(/dimension/);
  });

  it("saves whole, writing only the changed rows, with one change row a save", async () => {
    const [lookup] = await inA((tx) => listLookups(tx, brandA));
    const id = lookup?.id ?? "";
    const before = await inA((tx) => tx.select().from(lookupEntries).orderBy(lookupEntries.key));
    const untouched = before.find((e) => e.key === "frm_1");
    await inA((tx) =>
      updateLookup(
        tx,
        id,
        { label: "Form", fallback: { kind: "fixed", value: "Other forms" } },
        [
          { key: "frm_1", value: "Contact" },
          { key: "frm_2", value: "Get a quote" },
          { key: "frm_4", value: "Newsletter" },
        ],
        userA,
        "imported",
      ),
    );
    const after = await inA((tx) => tx.select().from(lookupEntries).orderBy(lookupEntries.key));
    expect(after.find((e) => e.key === "frm_1")?.updatedAt).toEqual(untouched?.updatedAt);
    expect(after.map((e) => [e.key, e.value])).toEqual([
      ["frm_1", "Contact"],
      ["frm_2", "Get a quote"],
      ["frm_4", "Newsletter"],
    ]);
    const [latest] = await inA((tx) => listLookupChanges(tx, id));
    expect(latest?.detail).toEqual({
      action: "imported",
      label: { from: "Form name", to: "Form" },
      fallback: { from: { kind: "raw" }, to: { kind: "fixed", value: "Other forms" } },
      added: [{ key: "frm_4", value: "Newsletter" }],
      renamed: [{ key: "frm_2", from: "Quote", to: "Get a quote" }],
      removed: [{ key: "frm_3", value: "Demo" }],
      counts: { added: 1, renamed: 1, removed: 1 },
    });
    // Saving it as it is logs nothing.
    await inA((tx) =>
      updateLookup(
        tx,
        id,
        { label: "Form", fallback: { kind: "fixed", value: "Other forms" } },
        after.map((e) => ({ key: e.key, value: e.value })),
        userA,
      ),
    );
    expect(await inA((tx) => listLookupChanges(tx, id))).toHaveLength(2);
  });

  it("archives before it deletes: a lookup a field reads can only be archived", async () => {
    const [lookup] = await inA((tx) => listLookups(tx, brandA));
    const id = lookup?.id ?? "";
    await inA((tx) =>
      createField(tx, A, brandA, {
        key: "lead_form",
        label: "Lead form",
        rules: [
          { when: [{ field: "form_name", op: "is", value: "Contact" }], then: { value: "yes" } },
        ],
        fallback: null,
      }),
    );
    expect(await refused(inA((tx) => deleteLookup(tx, id)))).toMatch(
      /lead_form reads form_name: archive it instead/,
    );
    await inA((tx) => setLookupArchived(tx, id, true, userA));
    expect(await inA((tx) => listLookups(tx, brandA))).toEqual([]);
    expect(await inA((tx) => listLookups(tx, brandA, { archived: true }))).toHaveLength(1);
    // Archived lookups still answer queries, so a brand still reports with it.
    expect((await inA((tx) => listBrandLookups(tx, brandA))).map((l) => l.key)).toEqual([
      "form_name",
    ]);
    await inA((tx) => setLookupArchived(tx, id, false, userA));
    const actions = (await inA((tx) => listLookupChanges(tx, id))).map((c) => c.detail.action);
    expect(actions.slice(0, 2)).toEqual(["restored", "archived"]);
  });

  it("deletes a lookup no field reads, with its entries and log", async () => {
    const id = await inA((tx) =>
      createLookup(
        tx,
        A,
        brandA,
        { ...forms, key: "pages", dimension: "web.page" },
        entries,
        userA,
      ),
    );
    expect(await inA((tx) => deleteLookup(tx, id))).toBe(true);
    expect(await inA((tx) => getLookup(tx, id))).toBeNull();
    expect((await inA((tx) => listEntriesOf(tx, [id]))).get(id)).toEqual([]);
  });

  it("archives, not deletes, a lookup a report groups by", async () => {
    const id = await inA((tx) =>
      createLookup(
        tx,
        A,
        brandA,
        { ...forms, key: "page_kind", dimension: "web.page" },
        entries,
        userA,
      ),
    );
    await inA((tx) =>
      tx.insert(reports).values({
        workspaceId: A,
        id: randomUUID(),
        brandId: brandA,
        name: "Pages",
        definition: { tabs: [{ modules: [{ type: "chart", breakdown: "page_kind" }] }] },
      }),
    );
    expect(await inA((tx) => reportsReadingKey(tx, brandA, "page_kind"))).toEqual([
      { id: expect.any(String), name: "Pages" },
    ]);
    // A key it merely starts with doesn't count.
    expect(await inA((tx) => reportsReadingKey(tx, brandA, "page"))).toEqual([]);
    await expect(inA((tx) => deleteLookup(tx, id))).rejects.toThrow(
      /The report “Pages” reads page_kind: archive it instead/,
    );
    // With the report gone, it can go too.
    await inA((tx) => tx.delete(reports).where(eq(reports.name, "Pages")));
    expect(await inA((tx) => deleteLookup(tx, id))).toBe(true);
  });

  it("lets a workspace template apply to a brand without its own of that key", async () => {
    await inA((tx) =>
      createLookup(
        tx,
        A,
        null,
        { ...forms, key: "utm_names", dimension: "order.utm_source", source: "shopify" },
        [{ key: "fb", value: "Facebook" }],
        userA,
      ),
    );
    const listed = await inA((tx) => listBrandLookups(tx, brandA));
    expect(listed.map((l) => [l.key, l.template])).toEqual([
      ["form_name", false],
      ["utm_names", true],
    ]);
    const own = await inA((tx) =>
      createLookup(
        tx,
        A,
        brandA,
        { ...forms, key: "utm_names", dimension: "order.utm_source", source: "shopify" },
        [],
        userA,
      ),
    );
    const after = await inA((tx) => listBrandLookups(tx, brandA));
    expect(after.find((l) => l.key === "utm_names")?.id).toBe(own);
    // Reset: the brand's own goes and the template applies again; a template can't be reset.
    const template = after.find((l) => l.key === "utm_names" && l.template);
    expect(template).toBeUndefined();
    expect(await inA((tx) => resetLookup(tx, own))).toBe(true);
    const reset = await inA((tx) => listBrandLookups(tx, brandA));
    const back = reset.find((l) => l.key === "utm_names");
    expect(back?.template).toBe(true);
    expect(await inA((tx) => resetLookup(tx, back?.id ?? ""))).toBe(false);
  });

  it("caps a brand at 50 lookups, archived ones included", async () => {
    await inB(async (tx) => {
      for (let i = 0; i < 50; i += 1) {
        await createLookup(tx, B, brandB, { ...forms, key: `l${i}` }, [], userB);
      }
    });
    expect(
      await refused(inB((tx) => createLookup(tx, B, brandB, { ...forms, key: "l50" }, [], userB))),
    ).toMatch(/50 lookups/);
  });

  it("keeps one workspace's lookups from another", async () => {
    const [lookup] = await inA((tx) => listLookups(tx, brandA));
    const id = lookup?.id ?? "";
    expect(await inB((tx) => getLookup(tx, id))).toBeNull();
    expect(await inB((tx) => listLookups(tx, brandA))).toEqual([]);
    expect(await inB((tx) => listBrandLookups(tx, brandA))).toEqual([]);
    expect(await inB((tx) => listLookupEntries(tx, id))).toEqual([]);
    expect(await inB((tx) => listLookupChanges(tx, id))).toEqual([]);
    expect(
      await inB((tx) => updateLookup(tx, id, { label: "x", fallback: { kind: "raw" } }, [], userB)),
    ).toBe(false);
    expect(await inB((tx) => setLookupArchived(tx, id, true, userB))).toBe(false);
    expect(await inB((tx) => deleteLookup(tx, id))).toBe(false);
    // RLS refuses a row written into another workspace.
    await expect(
      inB((tx) => createLookup(tx, A, brandA, { ...forms, key: "sneaky" }, [], userB)),
    ).rejects.toThrow();
    expect(await inA((tx) => listLookupEntries(tx, id))).toHaveLength(3);
  });
});
