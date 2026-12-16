// Blends (ADR 0042, step 2): a team's named sums and ratios of sourced inputs and their change
// log. One workspace never sees or changes another's.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BlendEdit, BlendInput } from "@backcast/core";
import {
  BlendError,
  blendChanges,
  blends,
  brands,
  connect,
  createBlend,
  engagements,
  createReport,
  deleteBlend,
  getBlend,
  publishReport,
  reportsReadingBlend,
  saveReport,
  listBlendChanges,
  listBlends,
  memberships,
  setBlendArchived,
  targets,
  targetsReadingBlend,
  updateBlend,
  users,
  workspaces,
  type BlendCheck,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userA2 = randomUUID();
const userB = randomUUID();
const brandA = randomUUID();
const brandA2 = randomUUID();
const brandB = randomUUID();

const totalSpend: BlendInput = {
  key: "total_ad_spend",
  label: "Total ad spend",
  direction: "neutral",
  definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
};
const mer: BlendInput = {
  key: "mer",
  label: "Whole-store ROAS",
  direction: "up",
  definition: {
    kind: "ratio",
    numerator: ["revenue@shopify"],
    denominator: ["spend@google-ads", "spend@meta-ads"],
    multiplier: 1,
  },
};
const edit = ({ label, direction, definition }: BlendInput): BlendEdit => ({
  label,
  direction,
  definition,
});

/** The semantic layer's check, which these tests stand in for: every definition passes. */
const ok: BlendCheck = () => null;

describe.runIf(adminUrl)("blends", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof BlendError ? e.message : Promise.reject(e)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_blends");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userA2, "a2@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, ids, members] of [
      [A, "alpha", [brandA, brandA2], [userA, userA2]],
      [B, "bravo", [brandB], [userB]],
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
        for (const userId of members) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role: "admin" });
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("makes a brand's blend, lists it with who made it, and logs its making", async () => {
    const id = await inA((tx) =>
      createBlend(tx, { workspaceId: A, brandId: brandA, userId: userA, blend: totalSpend }, ok),
    );
    const listed = await inA((tx) => listBlends(tx, brandA));
    expect(listed).toMatchObject([
      {
        id,
        brandId: brandA,
        ...totalSpend,
        templateKey: null,
        archivedAt: null,
        createdBy: userA,
        updatedBy: userA,
      },
    ]);
    expect(await inA((tx) => listBlends(tx, brandA2))).toEqual([]);
    expect(await inA((tx) => listBlends(tx, null))).toEqual([]);
    expect(await inA((tx) => listBlendChanges(tx, id))).toMatchObject([
      { changedBy: userA, detail: { action: "created", blend: edit(totalSpend) } },
    ]);
  });

  it("refuses a key the brand has, a bad key, a bare part and an empty ratio side", async () => {
    const make = (blend: unknown) =>
      refused(
        inA((tx) =>
          createBlend(
            tx,
            {
              workspaceId: A,
              brandId: brandA,
              userId: userA,
              blend: blend as BlendInput,
            },
            ok,
          ),
        ),
      );
    expect(await make(totalSpend)).toMatch(/already a blend called total_ad_spend/);
    expect(await make({ ...totalSpend, key: "Total!" })).toMatch(/^key:/);
    expect(
      await make({ ...totalSpend, key: "bare", definition: { kind: "sum", parts: ["spend"] } }),
    ).toMatch(/^definition\.parts\.0: a metric with its source/);
    expect(await make({ ...mer, definition: { ...mer.definition, denominator: [] } })).toMatch(
      /^definition\.denominator: needs at least one part/,
    );
    // The same key on another brand, and as a workspace template, is fine.
    await inA(async (tx) => {
      await createBlend(
        tx,
        { workspaceId: A, brandId: brandA2, userId: userA, blend: totalSpend },
        ok,
      );
      await createBlend(
        tx,
        { workspaceId: A, brandId: null, userId: userA, blend: totalSpend },
        ok,
      );
    });
    expect((await inA((tx) => listBlends(tx, null))).map((b) => b.key)).toEqual(["total_ad_spend"]);
  });

  it("stores nothing the catalog check refuses, and tells it a template from a brand's", async () => {
    const seen: boolean[] = [];
    const no: BlendCheck = (_definition, { template }) => {
      seen.push(template);
      return "spend@nowhere has no source";
    };
    const input = { ...totalSpend, key: "checked" };
    expect(
      await refused(
        inA((tx) =>
          createBlend(tx, { workspaceId: A, brandId: brandA, userId: userA, blend: input }, no),
        ),
      ),
    ).toBe("spend@nowhere has no source");
    expect(
      await refused(
        inA((tx) =>
          createBlend(tx, { workspaceId: A, brandId: null, userId: userA, blend: input }, no),
        ),
      ),
    ).toBe("spend@nowhere has no source");
    const id = await inA((tx) =>
      createBlend(tx, { workspaceId: A, brandId: null, userId: userA, blend: input }, ok),
    );
    expect(await refused(inA((tx) => updateBlend(tx, id, userA, edit(mer), no)))).toMatch(
      /no source/,
    );
    // Brand, template, then the stored template's edit.
    expect(seen).toEqual([false, true, true]);
    expect(await inA((tx) => getBlend(tx, id))).toMatchObject({ label: totalSpend.label });
    expect((await inA((tx) => listBlends(tx, brandA))).map((b) => b.key)).not.toContain("checked");
    await inA((tx) => deleteBlend(tx, id));
  });

  it("edits a blend for all dates and logs only what changed", async () => {
    const id = await inA((tx) =>
      createBlend(tx, { workspaceId: A, brandId: brandA, userId: userA, blend: mer }, ok),
    );
    const changed: BlendEdit = {
      ...edit(mer),
      label: "MER",
      definition: {
        kind: "ratio",
        numerator: ["revenue@shopify"],
        denominator: ["spend@meta-ads", "spend@tiktok-ads"],
        multiplier: 1,
      },
    };
    expect(await inA((tx) => updateBlend(tx, id, userA2, changed, ok))).toBe(true);
    // Saving it unchanged logs nothing.
    expect(await inA((tx) => updateBlend(tx, id, userA, changed, ok))).toBe(true);
    expect(await inA((tx) => getBlend(tx, id))).toMatchObject({
      key: "mer",
      ...changed,
      createdBy: userA,
      updatedBy: userA2,
    });
    const log = await inA((tx) => listBlendChanges(tx, id));
    expect(log.map((c) => c.detail.action)).toEqual(["edited", "created"]);
    expect(log[0]).toMatchObject({
      changedBy: userA2,
      detail: {
        action: "edited",
        changes: {
          label: { from: "Whole-store ROAS", to: "MER" },
          added: [{ side: "denominator", key: "spend@tiktok-ads" }],
          removed: [{ side: "denominator", key: "spend@google-ads" }],
        },
      },
    });
    expect(
      await refused(inA((tx) => updateBlend(tx, id, userA, { ...changed, label: "" }, ok))),
    ).toMatch(/^label:/);
    expect(await inA((tx) => updateBlend(tx, randomUUID(), userA, changed, ok))).toBe(false);
  });

  it("keeps the unit its check gives or the team chose, and logs a change of it (ADR 0044)", async () => {
    const ratioUnit: BlendCheck = (_d, { unit }) => ({ unit: unit ?? "ratio" });
    const input = { ...mer, key: "mer_unit" };
    const id = await inA((tx) =>
      createBlend(tx, { workspaceId: A, brandId: brandA, userId: userA, blend: input }, ratioUnit),
    );
    expect(await inA((tx) => getBlend(tx, id))).toMatchObject({ unit: "ratio" });
    expect((await inA((tx) => listBlendChanges(tx, id)))[0]?.detail).toMatchObject({
      action: "created",
      blend: { unit: "ratio" },
    });
    // A check that gives none, on an edit that names none, keeps it.
    expect(await inA((tx) => updateBlend(tx, id, userA, edit(input), ok))).toBe(true);
    expect(await inA((tx) => getBlend(tx, id))).toMatchObject({ unit: "ratio" });
    expect(await inA((tx) => listBlendChanges(tx, id))).toHaveLength(1);
    // The team's choice is passed to the check, which keeps it.
    const seen: unknown[] = [];
    const spy: BlendCheck = (d, ctx) => {
      seen.push(ctx.unit);
      return ratioUnit(d, ctx);
    };
    await inA((tx) => updateBlend(tx, id, userA, { ...edit(input), unit: "percent" }, spy));
    expect(seen).toEqual(["percent"]);
    const [last] = await inA((tx) => listBlendChanges(tx, id));
    expect(last?.detail).toEqual({
      action: "edited",
      changes: { unit: { from: "ratio", to: "percent" } },
    });
    // With no unit from the check or the team, none is stored.
    const none = await inA((tx) =>
      createBlend(
        tx,
        { workspaceId: A, brandId: brandA, userId: userA, blend: { ...mer, key: "mer_none" } },
        ok,
      ),
    );
    expect(await inA((tx) => getBlend(tx, none))).not.toHaveProperty("unit");
  });

  it("archives a blend out of the list, brings it back, and logs both", async () => {
    const [blend] = await inA((tx) => listBlends(tx, brandA2));
    const id = blend?.id ?? "";
    expect(await inA((tx) => setBlendArchived(tx, id, userA, true))).toBe(true);
    expect(await inA((tx) => setBlendArchived(tx, id, userA, true))).toBe(true);
    expect(await inA((tx) => listBlends(tx, brandA2))).toEqual([]);
    expect(
      (await inA((tx) => listBlends(tx, brandA2, { archived: true }))).map((b) => b.archivedAt),
    ).toEqual([expect.any(Date)]);
    expect(await inA((tx) => setBlendArchived(tx, id, userA2, false))).toBe(true);
    expect((await inA((tx) => listBlends(tx, brandA2))).map((b) => b.id)).toEqual([id]);
    expect(
      (await inA((tx) => listBlendChanges(tx, id))).map((c) => [c.detail.action, c.changedBy]),
    ).toEqual([
      ["restored", userA2],
      ["archived", userA],
      ["created", userA],
    ]);
  });

  it("deletes a blend with its change log", async () => {
    const id = await inA((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA2,
          userId: userA,
          blend: { ...totalSpend, key: "gone" },
        },
        ok,
      ),
    );
    expect(await inA((tx) => deleteBlend(tx, id))).toBe(true);
    expect(await inA((tx) => getBlend(tx, id))).toBeNull();
    expect(await inA((tx) => listBlendChanges(tx, id))).toEqual([]);
    expect(await inA((tx) => deleteBlend(tx, id))).toBe(false);
  });

  it("keeps each workspace's blends and change logs to itself", async () => {
    await inB(async (tx) => {
      await createBlend(
        tx,
        { workspaceId: B, brandId: brandB, userId: userB, blend: totalSpend },
        ok,
      );
    });
    const aBlends = await inA((tx) => tx.select({ id: blends.id }).from(blends));
    expect(aBlends.length).toBeGreaterThan(0);

    const seenFromB = await inB(async (tx) => ({
      blends: [...new Set((await tx.select().from(blends)).map((r) => r.workspaceId))],
      changes: [...new Set((await tx.select().from(blendChanges)).map((r) => r.workspaceId))],
      brandA: await listBlends(tx, brandA, { archived: true }),
      templates: await listBlends(tx, null),
    }));
    expect(seenFromB).toEqual({
      blends: [B],
      changes: [B],
      brandA: [],
      templates: [],
    });

    await inB(async (tx) => {
      for (const { id } of aBlends) {
        expect(await getBlend(tx, id)).toBeNull();
        expect(await listBlendChanges(tx, id)).toEqual([]);
        expect(await updateBlend(tx, id, userB, edit(mer), ok)).toBe(false);
        expect(await setBlendArchived(tx, id, userB, true)).toBe(false);
        expect(await deleteBlend(tx, id)).toBe(false);
      }
    });

    // Writing into A from B's scope is refused by RLS.
    const sneaky = await inB((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA,
          userId: userA,
          blend: { ...totalSpend, key: "sneaky" },
        },
        ok,
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(sneaky).not.toBeNull();
    expect(await inA((tx) => tx.select({ id: blends.id }).from(blends))).toHaveLength(
      aBlends.length,
    );
  });

  it("deletes a blend only while no report or version of one reads it (ADR 0042)", async () => {
    const kpis = (metrics: string[]) => ({
      version: 1,
      controls: [
        { id: "range", type: "date_range", default: "last_month", interactive: true },
        { id: "compare", type: "compare", default: "previous_period", interactive: true },
      ],
      tabs: [{ id: "t", name: "T", modules: [{ id: "k", type: "kpis", metrics }] }],
    });
    const make = (key: string) =>
      inA((tx) =>
        createBlend(
          tx,
          { workspaceId: A, brandId: brandA2, userId: userA, blend: { ...totalSpend, key } },
          ok,
        ),
      );
    const [read, near, free] = [await make("read_it"), await make("read"), await make("free")];
    const report = await inA((tx) =>
      createReport(tx, {
        brandId: brandA2,
        name: "Paid",
        definition: kpis(["blend.read_it", "spend@meta-ads"]),
        userId: userA,
      }),
    );
    // Another workspace's report naming the same key, under RLS, never holds A's blend.
    expect(await inB((tx) => reportsReadingBlend(tx, brandA2, "read_it"))).toEqual([]);
    expect(await inA((tx) => reportsReadingBlend(tx, brandA2, "read_it"))).toEqual([
      { id: report.id, name: "Paid" },
    ]);
    expect(await refused(inA((tx) => deleteBlend(tx, read)))).toBe(
      "Total ad spend can't be deleted: the report “Paid” reads it. Archive it instead.",
    );
    // `blend.read` is a different key from `blend.read_it`, and nothing reads the third.
    expect(await inA((tx) => deleteBlend(tx, near))).toBe(true);
    expect(await inA((tx) => deleteBlend(tx, free))).toBe(true);
    // Published, then dropped from the draft: the published version still reads it.
    await inA(async (tx) => {
      const published = await publishReport(tx, {
        brandId: brandA2,
        id: report.id,
        loadedAt: report.updatedAt,
        userId: userA,
      });
      await saveReport(tx, {
        brandId: brandA2,
        id: report.id,
        name: "Paid",
        definition: kpis(["spend@meta-ads"]),
        loadedAt: published?.updatedAt ?? report.updatedAt,
        userId: userA,
      });
    });
    expect(await refused(inA((tx) => deleteBlend(tx, read)))).toMatch(/“Paid” reads it/);
    expect(await inA((tx) => getBlend(tx, read))).not.toBeNull();
    expect(await inA((tx) => deleteBlend(tx, randomUUID()))).toBe(false);
  });

  it("deletes a blend only while no target reads it (ADR 0042, step 7)", async () => {
    const make = (key: string) =>
      inA((tx) =>
        createBlend(
          tx,
          { workspaceId: A, brandId: brandA2, userId: userA, blend: { ...totalSpend, key } },
          ok,
        ),
      );
    const targeted = await make("targeted");
    const engagement = randomUUID();
    const target = randomUUID();
    await inA(async (tx) => {
      await tx
        .insert(engagements)
        .values({ workspaceId: A, id: engagement, brandId: brandA2, name: "Autumn" });
      await tx.insert(targets).values({
        workspaceId: A,
        id: target,
        brandId: brandA2,
        engagementId: engagement,
        metricKey: "blend.targeted",
        rule: "stay_below",
        period: "month",
        reads: "brand",
      });
    });
    expect(await inA((tx) => targetsReadingBlend(tx, brandA2, "targeted"))).toEqual([
      { id: target, owner: "Autumn" },
    ]);
    // Under RLS another workspace never sees A's targets.
    expect(await inB((tx) => targetsReadingBlend(tx, brandA2, "targeted"))).toEqual([]);
    expect(await refused(inA((tx) => deleteBlend(tx, targeted)))).toBe(
      "Total ad spend can't be deleted: a target on “Autumn” reads it. Archive it instead.",
    );
    // Once the target is gone, nothing reads it.
    await inA((tx) => tx.delete(targets).where(eq(targets.id, target)));
    expect(await inA((tx) => deleteBlend(tx, targeted))).toBe(true);
  });
});
