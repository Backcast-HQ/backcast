// Custom dimensions (ADR 0014): a brand's own fields override the workspace's templates, reset
// brings the template back, references are checked on every change, and one workspace never sees
// or changes another's.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FieldDefinition } from "@backcast/core";
import {
  brands,
  connect,
  copyBrandFields,
  createField,
  customDimensions,
  deleteField,
  FieldRuleError,
  listBrandFields,
  listFieldTemplates,
  makeFieldTemplate,
  setBrandFieldEnabled,
  setTemplateEnabled,
  updateField,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA1 = randomUUID();
const brandA2 = randomUUID();
const brandB = randomUUID();

const channel: FieldDefinition = {
  label: "Channel",
  rules: [
    { when: [{ field: "platform", op: "is", value: "google-ads" }], then: { value: "Search" } },
    {
      when: [{ field: "campaign_name", op: "contains", value: "prospecting" }],
      then: { value: "Prospecting" },
    },
  ],
  fallback: { value: "Other" },
};
/** Reads channel. */
const paid: FieldDefinition = {
  label: "Paid or not",
  rules: [{ when: [{ field: "channel", op: "is_set" }], then: { value: "Paid" } }],
  fallback: null,
};

describe.runIf(adminUrl)("custom dimensions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof FieldRuleError ? e.message : Promise.reject(e)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_custom_dimensions");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, ids] of [
      [A, "alpha", [brandA1, brandA2]],
      [B, "bravo", [brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of ids) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: `${slug} ${id.slice(0, 4)}`,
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

  it("adds a brand's field and lists it with its rules", async () => {
    const id = await inA((tx) => createField(tx, A, brandA1, { key: "channel", ...channel }));
    const fields = await inA((tx) => listBrandFields(tx, brandA1));
    expect(fields).toMatchObject([
      { id, key: "channel", source: "brand", overridesTemplate: false, enabled: true, ...channel },
    ]);
    expect(await inA((tx) => listBrandFields(tx, brandA2))).toEqual([]);
  });

  it("refuses a second field with the same key, a bad key, and a broken pattern", async () => {
    expect(
      await refused(inA((tx) => createField(tx, A, brandA1, { key: "channel", ...channel }))),
    ).toMatch(/already a field called channel/);
    expect(
      await refused(inA((tx) => createField(tx, A, brandA1, { key: "Channel!", ...channel }))),
    ).toMatch(/^Key:/);
    expect(
      await refused(inA((tx) => createField(tx, A, brandA1, { key: "platform", ...channel }))),
    ).toMatch(/campaign field/);
    const broken: FieldDefinition = {
      label: "Broken",
      rules: [
        { when: [{ field: "campaign_name", op: "matches", pattern: "(" }], then: { value: "x" } },
      ],
      fallback: null,
    };
    expect(
      await refused(inA((tx) => createField(tx, A, brandA1, { key: "broken", ...broken }))),
    ).toMatch(/pattern/);
  });

  it("keeps a rule's any and its groups as saved, and refuses an empty group", async () => {
    const tier: FieldDefinition = {
      label: "Tier",
      rules: [
        {
          match: "any",
          when: [
            { field: "platform", op: "is", value: "meta-ads" },
            {
              op: "all",
              when: [
                { field: "campaign_name", op: "contains", value: "brand" },
                { field: "campaign_name", op: "contains", value: "search" },
              ],
            },
          ],
          then: { value: "Top" },
        },
      ],
      fallback: null,
    };
    const id = await inA((tx) => createField(tx, A, brandA1, { key: "tier", ...tier }));
    const saved = await inA((tx) => listBrandFields(tx, brandA1));
    expect(saved.find((f) => f.key === "tier")?.rules).toEqual(tier.rules);
    const empty = {
      ...tier,
      rules: [{ when: [{ op: "any", when: [] }], then: { value: "x" } }],
    } as unknown as FieldDefinition;
    expect(await refused(inA((tx) => updateField(tx, id, empty)))).toMatch(/add a condition/);
    await inA((tx) => deleteField(tx, id));
  });

  it("refuses a reference to a missing field and a cycle, and writes nothing", async () => {
    const before = await inA((tx) => listBrandFields(tx, brandA1));
    expect(
      await refused(inA((tx) => createField(tx, A, brandA1, { key: "paid", ...paid }))),
    ).toBeNull();
    // channel reading paid, which reads channel.
    const loop: FieldDefinition = {
      ...channel,
      rules: [{ when: [{ field: "paid", op: "is", value: "Paid" }], then: { value: "x" } }],
    };
    const id = before[0]?.id ?? "";
    expect(await refused(inA((tx) => updateField(tx, id, loop)))).toMatch(/can't read itself/);
    const missing: FieldDefinition = {
      ...channel,
      fallback: { field: "nowhere", delimiter: "_", part: 1 },
    };
    expect(await refused(inA((tx) => updateField(tx, id, missing)))).toMatch(
      /nowhere.*doesn't exist/,
    );
    const after = await inA((tx) => listBrandFields(tx, brandA1));
    expect(after.find((f) => f.key === "channel")?.rules).toEqual(channel.rules);
  });

  it("won't turn off or delete a field another enabled field reads", async () => {
    expect(
      await refused(inA((tx) => setBrandFieldEnabled(tx, A, brandA1, "channel", false))),
    ).toMatch(/paid reads channel, which is turned off/);
    const channelId =
      (await inA((tx) => listBrandFields(tx, brandA1))).find((f) => f.key === "channel")?.id ?? "";
    expect(await refused(inA((tx) => deleteField(tx, channelId)))).toMatch(
      /channel, which doesn't exist/,
    );
    // Turning off the reader first, then the field it read, is fine.
    expect(await inA((tx) => setBrandFieldEnabled(tx, A, brandA1, "paid", false))).toBe(true);
    expect(await inA((tx) => setBrandFieldEnabled(tx, A, brandA1, "channel", false))).toBe(true);
    const fields = await inA((tx) => listBrandFields(tx, brandA1));
    expect(fields.map((f) => [f.key, f.enabled])).toEqual([
      ["channel", false],
      ["paid", false],
    ]);
    await inA((tx) => setBrandFieldEnabled(tx, A, brandA1, "channel", true));
  });

  it("makes a brand's field the workspace default, which other brands inherit", async () => {
    const channelId =
      (await inA((tx) => listBrandFields(tx, brandA1))).find((f) => f.key === "channel")?.id ?? "";
    expect(await inA((tx) => makeFieldTemplate(tx, A, channelId))).toBe(true);
    expect((await inA(listFieldTemplates)).map((t) => t.key)).toEqual(["channel"]);
    for (const brand of [brandA1, brandA2]) {
      const fields = await inA((tx) => listBrandFields(tx, brand));
      expect(fields.find((f) => f.key === "channel")).toMatchObject({
        source: "template",
        brandId: null,
        ...channel,
      });
    }
  });

  it("overrides a template for one brand, and reset brings the template back", async () => {
    const edited = { ...channel, fallback: { value: "Elsewhere" } };
    const id = await inA((tx) => createField(tx, A, brandA2, { key: "channel", ...edited }));
    const mine = (await inA((tx) => listBrandFields(tx, brandA2)))[0];
    expect(mine).toMatchObject({
      id,
      source: "brand",
      overridesTemplate: true,
      fallback: { value: "Elsewhere" },
    });
    expect(
      (await inA((tx) => listBrandFields(tx, brandA1))).find((f) => f.key === "channel")?.fallback,
    ).toEqual({
      value: "Other",
    });
    expect(await inA((tx) => deleteField(tx, id))).toBe(true);
    expect((await inA((tx) => listBrandFields(tx, brandA2)))[0]).toMatchObject({
      source: "template",
      fallback: { value: "Other" },
    });
  });

  it("turning off an inherited template gives the brand its own copy, turned off", async () => {
    expect(await inA((tx) => setBrandFieldEnabled(tx, A, brandA2, "channel", false))).toBe(true);
    expect((await inA((tx) => listBrandFields(tx, brandA2)))[0]).toMatchObject({
      source: "brand",
      overridesTemplate: true,
      enabled: false,
    });
    expect(
      (await inA((tx) => listBrandFields(tx, brandA1))).find((f) => f.key === "channel")?.enabled,
    ).toBe(true);
  });

  it("won't turn off a template a brand's field reads", async () => {
    const template = (await inA(listFieldTemplates))[0];
    // brandA1's paid is off; turn it on so it reads the template.
    await inA((tx) => setBrandFieldEnabled(tx, A, brandA1, "paid", true));
    expect(await refused(inA((tx) => setTemplateEnabled(tx, template?.id ?? "", false)))).toMatch(
      /paid reads channel, which is turned off/,
    );
  });

  it("copies another brand's own fields, skipping or replacing keys it has", async () => {
    // brandA2 has channel turned off, so a copied field reading it is refused.
    expect(await refused(inA((tx) => copyBrandFields(tx, A, brandA1, brandA2)))).toMatch(
      /paid reads channel, which is turned off/,
    );
    const off = (await inA((tx) => listBrandFields(tx, brandA2)))[0]?.id ?? "";
    await inA((tx) => deleteField(tx, off));
    const result = await inA((tx) => copyBrandFields(tx, A, brandA1, brandA2));
    // brandA1's own fields: paid only (channel is the template now).
    expect(result).toEqual({ copied: ["paid"], skipped: [] });
    const again = await inA((tx) => copyBrandFields(tx, A, brandA1, brandA2));
    expect(again).toEqual({ copied: [], skipped: ["paid"] });
    const replaced = await inA((tx) => copyBrandFields(tx, A, brandA1, brandA2, { replace: true }));
    expect(replaced).toEqual({ copied: ["paid"], skipped: [] });
    expect(await refused(inA((tx) => copyBrandFields(tx, A, brandA1, brandA1)))).toMatch(
      /another brand/,
    );
  });

  it("checks two changes at once one after the other, so they can't break a reference together", async () => {
    const baseId = await inA((tx) =>
      createField(tx, A, brandA2, { key: "base", label: "Base", rules: [], fallback: null }),
    );
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let deleted = () => {};
    const deletedYet = new Promise<void>((resolve) => (deleted = resolve));
    // Deletes base and holds its transaction (and the check's lock) open.
    const removing = inA(async (tx) => {
      await deleteField(tx, baseId);
      deleted();
      await gate;
    });
    await deletedYet;
    // Adds a field reading base: fine on its own snapshot, but its check waits for the delete.
    const adding = refused(
      inA((tx) =>
        createField(tx, A, brandA2, {
          key: "reads_base",
          label: "Reads base",
          rules: [{ when: [{ field: "base", op: "is_set" }], then: { value: "x" } }],
          fallback: null,
        }),
      ),
    );
    await new Promise((r) => setTimeout(r, 200));
    release();
    await removing;
    expect(await adding).toMatch(/reads_base reads base, which doesn't exist/);
  });

  it("makes a turned-off field a turned-off workspace default", async () => {
    await inA((tx) =>
      createField(tx, A, brandA2, {
        key: "quiet",
        label: "Quiet",
        rules: [],
        fallback: null,
        enabled: false,
      }),
    );
    const id =
      (await inA((tx) => listBrandFields(tx, brandA2))).find((f) => f.key === "quiet")?.id ?? "";
    expect(await inA((tx) => makeFieldTemplate(tx, A, id))).toBe(true);
    expect((await inA(listFieldTemplates)).find((t) => t.key === "quiet")?.enabled).toBe(false);
    expect(
      (await inA((tx) => listBrandFields(tx, brandA1))).find((f) => f.key === "quiet")?.enabled,
    ).toBe(false);
  });

  it("keeps each workspace's fields to itself", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      createField(tx, B, brandB, { key: "channel", ...channel }),
    );
    const seenFromB = await conn.tenant.withWorkspace(B, async (tx) => ({
      rows: (await tx.select().from(customDimensions)).map((r) => r.workspaceId),
      brandA1: await listBrandFields(tx, brandA1),
      templates: await listFieldTemplates(tx),
    }));
    expect(seenFromB).toEqual({ rows: [B], brandA1: [], templates: [] });

    const aIds = (
      await inA((tx) => tx.select({ id: customDimensions.id }).from(customDimensions))
    ).map((r) => r.id);
    await conn.tenant.withWorkspace(B, async (tx) => {
      for (const id of aIds) {
        expect(await updateField(tx, id, channel)).toBe(false);
        expect(await deleteField(tx, id)).toBe(false);
        expect(await makeFieldTemplate(tx, B, id)).toBe(false);
        expect(await setTemplateEnabled(tx, id, false)).toBe(false);
      }
      expect(await setBrandFieldEnabled(tx, B, brandA1, "paid", false)).toBe(false);
      // Copying from a brand it can't see copies nothing.
      expect(await copyBrandFields(tx, B, brandA1, brandB)).toEqual({ copied: [], skipped: [] });
    });
    // Writing a row into A from B's scope is refused by RLS.
    const err = await conn.tenant
      .withWorkspace(B, (tx) => createField(tx, A, brandA1, { key: "sneaky", ...channel }))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).not.toBeNull();
    expect((await inA((tx) => tx.select().from(customDimensions))).length).toBe(aIds.length);
  });
});
