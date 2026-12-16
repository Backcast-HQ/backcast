// Custom metrics (ADR 0044, Decision 9, Stack B step 1): a team's own metrics, built by filtering
// and calculating, their change log, and what may delete one. One workspace never sees or changes
// another's.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomMetricEdit, CustomMetricInput, SourceConditions } from "@backcast/core";
import {
  brands,
  connect,
  createBlend,
  createCustomMetric,
  reports,
  CustomMetricError,
  customMetricChanges,
  customMetrics,
  deleteBlend,
  deleteCustomMetric,
  engagements,
  getCustomMetric,
  listCustomMetricChanges,
  listCustomMetrics,
  memberships,
  readersOfMetric,
  BlendError,
  setCustomMetricArchived,
  targets,
  updateCustomMetric,
  users,
  workspaces,
  type Connection,
  type CustomMetricCheck,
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

const where: SourceConditions[] = [
  { source: "ga4", match: "all", when: [{ field: "web.event_name", op: "is", value: "purchase" }] },
];
const purchases: CustomMetricInput = {
  key: "purchases",
  label: "Purchases",
  unit: "count",
  direction: "up",
  definition: { kind: "filtered", of: { kind: "metric", key: "key_events@ga4" }, where },
};
const rate = (of: string): CustomMetricInput => ({
  key: "purchase_rate",
  label: "Purchase rate",
  unit: "percent",
  direction: "up",
  definition: {
    kind: "calculated",
    op: "multiply",
    left: {
      kind: "calculated",
      op: "divide",
      left: { kind: "metric", key: of },
      right: { kind: "metric", key: "sessions@ga4" },
    },
    right: { kind: "number", value: 100 },
  },
});
const edit = ({ key: _key, ...rest }: CustomMetricInput): CustomMetricEdit => rest;

/** The semantic layer's check, which these tests stand in for: every definition reads GA4. */
const ga4: CustomMetricCheck = async () => ({ sources: ["ga4"] });

describe.runIf(adminUrl)("custom metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) =>
        e instanceof CustomMetricError || e instanceof BlendError ? e.message : Promise.reject(e),
    );
  const make = (metric: CustomMetricInput, brandId: string | null = brandA, check = ga4) =>
    inA((tx) => createCustomMetric(tx, { workspaceId: A, brandId, userId: userA, metric }, check));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_custom_metrics");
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

  it("makes a brand's custom metric on the source its check names, and logs its making", async () => {
    const id = await make(purchases);
    expect(await inA((tx) => listCustomMetrics(tx, brandA))).toMatchObject([
      {
        id,
        brandId: brandA,
        ...purchases,
        source: "ga4",
        queryKey: "metric.purchases@ga4",
        archivedAt: null,
        createdBy: userA,
        updatedBy: userA,
      },
    ]);
    expect(await inA((tx) => listCustomMetrics(tx, brandA2))).toEqual([]);
    expect(await inA((tx) => listCustomMetrics(tx, null))).toEqual([]);
    expect(await inA((tx) => listCustomMetricChanges(tx, id))).toMatchObject([
      { changedBy: userA, detail: { action: "created", metric: edit(purchases) } },
    ]);
  });

  it("refuses a key the brand has as a metric or a blend, a bad key, a bare metric and a lone metric", async () => {
    expect(await refused(make(purchases))).toBe("There's already a custom metric called purchases");
    expect(await refused(make({ ...purchases, key: "Purchases!" }))).toMatch(/^key:/);
    expect(
      await refused(
        make({
          ...purchases,
          key: "bare",
          definition: { kind: "filtered", of: { kind: "metric", key: "sessions" }, where },
        }),
      ),
    ).toMatch(/^definition\.of\.key: a metric with its source/);
    expect(
      await refused(
        make({ ...purchases, key: "alias", definition: { kind: "metric", key: "sessions@ga4" } }),
      ),
    ).toMatch(/^definition: calculate or filter a metric/);
    // A blend's key is a custom metric's too, and the other way round.
    await inA((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA,
          userId: userA,
          blend: {
            key: "all_spend",
            label: "All spend",
            direction: "neutral",
            definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
          },
        },
        () => null,
      ),
    );
    expect(await refused(make({ ...purchases, key: "all_spend" }))).toBe(
      "There's already a blend called all_spend",
    );
    expect(
      await refused(
        inA((tx) =>
          createBlend(
            tx,
            {
              workspaceId: A,
              brandId: brandA,
              userId: userA,
              blend: {
                key: "purchases",
                label: "P",
                direction: "up",
                definition: { kind: "sum", parts: ["key_events@ga4"] },
              },
            },
            () => null,
          ),
        ),
      ),
    ).toBe("There's already a custom metric called purchases");
    // The same key on another brand, and as a workspace template, is fine.
    await make(purchases, brandA2);
    await make(purchases, null);
    expect((await inA((tx) => listCustomMetrics(tx, null))).map((m) => m.key)).toEqual([
      "purchases",
    ]);
  });

  it("stores nothing the semantic check refuses, and tells it what it checks", async () => {
    const seen: unknown[] = [];
    const no: CustomMetricCheck = async (_tx, candidate) => {
      seen.push(candidate);
      return { problem: "metric.purchase_rate@ga4 reads itself" };
    };
    const input = rate("metric.purchases@ga4");
    expect(await refused(make(input, brandA, no))).toBe("metric.purchase_rate@ga4 reads itself");
    expect(seen).toEqual([
      {
        brandId: brandA,
        key: "purchase_rate",
        unit: "percent",
        definition: input.definition,
        id: null,
      },
    ]);
    expect((await inA((tx) => listCustomMetrics(tx, brandA))).map((m) => m.key)).not.toContain(
      "purchase_rate",
    );
    const id = await make(input);
    expect(await refused(inA((tx) => updateCustomMetric(tx, id, userA, edit(input), no)))).toMatch(
      /reads itself/,
    );
    expect(seen.at(-1)).toMatchObject({ id, key: "purchase_rate" });
  });

  it("edits a metric for all dates, logs only what changed, and keeps its source", async () => {
    const id = await make({ ...rate("metric.purchases@ga4"), key: "edited" });
    const changed: CustomMetricEdit = {
      ...edit(rate("conversions@ga4")),
      label: "Conversion rate",
    };
    expect(await inA((tx) => updateCustomMetric(tx, id, userA2, changed, ga4))).toBe(true);
    expect(await inA((tx) => getCustomMetric(tx, id))).toMatchObject({
      ...changed,
      key: "edited",
      source: "ga4",
      updatedBy: userA2,
      createdBy: userA,
    });
    const [last] = await inA((tx) => listCustomMetricChanges(tx, id));
    expect(last?.detail).toEqual({
      action: "edited",
      changes: {
        label: { from: "Purchase rate", to: "Conversion rate" },
        definition: {
          from: rate("metric.purchases@ga4").definition,
          to: rate("conversions@ga4").definition,
        },
      },
    });
    // The same edit again changes nothing, and logs nothing.
    expect(await inA((tx) => updateCustomMetric(tx, id, userA2, changed, ga4))).toBe(true);
    expect(await inA((tx) => listCustomMetricChanges(tx, id))).toHaveLength(2);
    // An edit that reads another source would change its key: refused.
    const meta: CustomMetricCheck = async () => ({ sources: ["meta-ads"] });
    expect(await refused(inA((tx) => updateCustomMetric(tx, id, userA, changed, meta)))).toBe(
      "Conversion rate reads ga4, and this would read meta-ads: make a new metric for it",
    );
    const both: CustomMetricCheck = async () => ({ sources: ["ga4", "meta-ads"] });
    expect(await refused(inA((tx) => updateCustomMetric(tx, id, userA, changed, both)))).toBe(
      "Conversion rate reads ga4, and this would read ga4 and meta-ads: make a new metric for it",
    );
    expect(await inA((tx) => updateCustomMetric(tx, randomUUID(), userA, changed, ga4))).toBe(
      false,
    );
  });

  it("keeps a metric of several sources with no source, asked for without one, and lets an edit read any (ADR 0045)", async () => {
    const both: CustomMetricCheck = async () => ({ sources: ["ga4", "meta-ads"] });
    const id = await make({ ...purchases, key: "across" }, brandA, both);
    const made = await inA((tx) => getCustomMetric(tx, id));
    expect(made).toMatchObject({ source: null, queryKey: "metric.across" });
    const changed = edit({ ...purchases, label: "Across" });
    expect(await inA((tx) => updateCustomMetric(tx, id, userA, changed, ga4))).toBe(true);
    expect(await inA((tx) => getCustomMetric(tx, id))).toMatchObject({
      source: null,
      queryKey: "metric.across",
      label: "Across",
    });
  });

  it("archives a metric out of the list, brings it back, and logs both", async () => {
    const id = await make({ ...purchases, key: "archived" });
    expect(await inA((tx) => setCustomMetricArchived(tx, id, userA, true))).toBe(true);
    expect((await inA((tx) => listCustomMetrics(tx, brandA))).map((m) => m.key)).not.toContain(
      "archived",
    );
    expect(
      (await inA((tx) => listCustomMetrics(tx, brandA, { archived: true }))).map((m) => m.key),
    ).toContain("archived");
    // Archiving again logs nothing.
    expect(await inA((tx) => setCustomMetricArchived(tx, id, userA, true))).toBe(true);
    expect(await inA((tx) => setCustomMetricArchived(tx, id, userA, false))).toBe(true);
    expect(
      (await inA((tx) => listCustomMetricChanges(tx, id))).map((c) => c.detail.action),
    ).toEqual(["restored", "archived", "created"]);
  });

  it("deletes a metric only while no report, target, custom metric or blend reads it", async () => {
    const kpis = (metrics: string[]) => ({
      version: 1,
      controls: [
        { id: "range", type: "date_range", default: "last_month", interactive: true },
        { id: "compare", type: "compare", default: "previous_period", interactive: true },
      ],
      tabs: [{ id: "t", name: "T", modules: [{ id: "k", type: "kpis", metrics }] }],
    });
    const base = await make({ ...purchases, key: "base" }, brandA2);
    const near = await make({ ...purchases, key: "base_2" }, brandA2);
    const reader = await make({ ...rate("metric.base@ga4"), key: "reads_base" }, brandA2);
    expect(await inA((tx) => readersOfMetric(tx, brandA2, "metric.base@ga4"))).toEqual({
      reports: [],
      targets: [],
      customMetrics: [{ id: reader, key: "reads_base", label: "Purchase rate" }],
      blends: [],
    });
    expect(await refused(inA((tx) => deleteCustomMetric(tx, base)))).toBe(
      "Purchases can't be deleted: the custom metric “Purchase rate” reads it. Archive it instead.",
    );
    // `metric.base_2@ga4` is a different key, and nothing reads it.
    expect(await inA((tx) => deleteCustomMetric(tx, near))).toBe(true);
    // An archived reader still reads it: it still answers.
    await inA((tx) => setCustomMetricArchived(tx, reader, userA, true));
    expect(await refused(inA((tx) => deleteCustomMetric(tx, base)))).toMatch(/reads it/);
    // Once the reader is gone, a report holds it.
    expect(await inA((tx) => deleteCustomMetric(tx, reader))).toBe(true);
    // Written as stored: report definitions take custom metric keys from Stack B's last step.
    const report = { id: randomUUID() };
    await inA((tx) =>
      tx.insert(reports).values({
        workspaceId: A,
        id: report.id,
        brandId: brandA2,
        name: "Funnel",
        definition: kpis(["metric.base@ga4", "sessions@ga4"]),
      }),
    );
    expect(await refused(inA((tx) => deleteCustomMetric(tx, base)))).toBe(
      "Purchases can't be deleted: the report “Funnel” reads it. Archive it instead.",
    );
    expect(await inA((tx) => readersOfMetric(tx, brandA2, "metric.base@ga4"))).toMatchObject({
      reports: [{ id: report.id, name: "Funnel" }],
    });
    expect(await inA((tx) => getCustomMetric(tx, base))).not.toBeNull();
    expect(await inA((tx) => deleteCustomMetric(tx, randomUUID()))).toBe(false);
  });

  it("finds a target set on a key, and keeps a blend a custom metric reads", async () => {
    const engagement = randomUUID();
    const target = randomUUID();
    await inA(async (tx) => {
      await tx
        .insert(engagements)
        .values({ workspaceId: A, id: engagement, brandId: brandA2, name: "Spring" });
      await tx.insert(targets).values({
        workspaceId: A,
        id: target,
        brandId: brandA2,
        engagementId: engagement,
        metricKey: "blend.spend_all",
        rule: "stay_below",
        period: "month",
        reads: "brand",
      });
    });
    expect((await inA((tx) => readersOfMetric(tx, brandA2, "blend.spend_all"))).targets).toEqual([
      { id: target, owner: "Spring" },
    ]);
    await inA((tx) => tx.delete(targets).where(eq(targets.id, target)));

    const blend = await inA((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA2,
          userId: userA,
          blend: {
            key: "spend_all",
            label: "All spend",
            direction: "neutral",
            definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
          },
        },
        () => null,
      ),
    );
    const reader = await make(
      {
        key: "spend_in_thousands",
        label: "Spend (thousands)",
        unit: "currency",
        direction: "neutral",
        definition: {
          kind: "calculated",
          op: "divide",
          left: { kind: "metric", key: "blend.spend_all" },
          right: { kind: "number", value: 1000 },
        },
      },
      brandA2,
    );
    expect(await refused(inA((tx) => deleteBlend(tx, blend)))).toBe(
      "All spend can't be deleted: the custom metric “Spend (thousands)” reads it. Archive it instead.",
    );
    await inA((tx) => deleteCustomMetric(tx, reader));
    expect(await inA((tx) => deleteBlend(tx, blend))).toBe(true);
  });

  it("keeps each workspace's custom metrics and change logs to itself", async () => {
    await inB((tx) =>
      createCustomMetric(
        tx,
        { workspaceId: B, brandId: brandB, userId: userB, metric: purchases },
        ga4,
      ),
    );
    const aMetrics = await inA((tx) => tx.select({ id: customMetrics.id }).from(customMetrics));
    expect(aMetrics.length).toBeGreaterThan(0);

    const seenFromB = await inB(async (tx) => ({
      metrics: [...new Set((await tx.select().from(customMetrics)).map((r) => r.workspaceId))],
      changes: [
        ...new Set((await tx.select().from(customMetricChanges)).map((r) => r.workspaceId)),
      ],
      brandA: await listCustomMetrics(tx, brandA, { archived: true }),
      templates: await listCustomMetrics(tx, null),
      readers: await readersOfMetric(tx, brandA2, "metric.base@ga4"),
    }));
    expect(seenFromB).toEqual({
      metrics: [B],
      changes: [B],
      brandA: [],
      templates: [],
      readers: { reports: [], targets: [], customMetrics: [], blends: [] },
    });

    await inB(async (tx) => {
      for (const { id } of aMetrics) {
        expect(await getCustomMetric(tx, id)).toBeNull();
        expect(await listCustomMetricChanges(tx, id)).toEqual([]);
        expect(await updateCustomMetric(tx, id, userB, edit(purchases), ga4)).toBe(false);
        expect(await setCustomMetricArchived(tx, id, userB, true)).toBe(false);
        expect(await deleteCustomMetric(tx, id)).toBe(false);
      }
    });

    // Writing into A from B's scope is refused by RLS.
    const sneaky = await inB((tx) =>
      createCustomMetric(
        tx,
        {
          workspaceId: A,
          brandId: brandA,
          userId: userA,
          metric: { ...purchases, key: "sneaky" },
        },
        ga4,
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(sneaky).not.toBeNull();
    expect(await inA((tx) => tx.select({ id: customMetrics.id }).from(customMetrics))).toHaveLength(
      aMetrics.length,
    );
  });
});
