// Managing engagements, efforts and targets (ADR 0011): every call is held to its brand and its
// workspace; merges never lose history; a reader outside the team never gets an internal target.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  effortLinks,
  efforts,
  memberships,
  targets,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assignEfforts,
  createEffort,
  createEngagement,
  createTarget,
  deleteEffort,
  deleteTarget,
  GoalNotFoundError,
  GoalRuleError,
  listEfforts,
  listEngagements,
  listTargets,
  listTargetVersions,
  mergeEfforts,
  renameEffort,
  setEffortDates,
  setEffortStatus,
  setTargetValue,
  setTargetVisibility,
  updateEngagement,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const other = randomUUID();
const brandB = randomUUID();
const conn = randomUUID();
const user = randomUUID();

describe.runIf(adminUrl)("managing goals", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(B, fn);
  /** A discovered effort with one link, as discovery would make it. */
  const discovered = (
    name: string,
    externalId: string,
    days: { firstDay: string; lastDay: string } = { firstDay: "2026-01-01", lastDay: "2026-01-31" },
  ) =>
    inA(async (tx) => {
      const id = randomUUID();
      await tx.insert(efforts).values({
        workspaceId: A,
        id,
        brandId: brand,
        name,
        channel: "paid_social",
        origin: "discovered",
      });
      await tx.insert(effortLinks).values({
        workspaceId: A,
        brandId: brand,
        connectionId: conn,
        objectType: "ad_campaign",
        externalId,
        effortId: id,
        ...days,
      });
      return id;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_goals_manage");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    const store = (workspaceId: string, id: string) => ({
      workspaceId,
      id,
      name: "Store",
      reportingTimeZone: "UTC",
      reportingCurrency: "USD",
    });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "gm-a" });
      await tx.insert(brands).values([store(A, brand), store(A, other)]);
      await tx.insert(memberships).values({ workspaceId: A, userId: user, role: "owner" });
      await tx.insert(connections).values({
        workspaceId: A,
        id: conn,
        brandId: brand,
        provider: "meta-ads",
        externalAccountId: "act_1",
        name: "Meta",
      });
    });
    await inB(async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "gm-b" });
      await tx.insert(brands).values(store(B, brandB));
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("makes and lists engagements with their effort counts, and checks dates", async () => {
    const id = await inA((tx) =>
      createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "  Spring launch ",
        startsOn: "2026-03-01",
        endsOn: "2026-05-31",
      }),
    );
    expect(await inA((tx) => listEngagements(tx, brand))).toEqual([
      {
        id,
        name: "Spring launch",
        startsOn: "2026-03-01",
        endsOn: "2026-05-31",
        status: "active",
        efforts: 0,
      },
    ]);
    await expect(
      inA((tx) => updateEngagement(tx, brand, id, { endsOn: "2026-02-01" })),
    ).rejects.toThrow(GoalRuleError);
    // Another brand's id for this engagement: not found.
    await expect(inA((tx) => updateEngagement(tx, other, id, { name: "x" }))).rejects.toThrow(
      GoalNotFoundError,
    );
    // Another workspace sees none of it.
    expect(await inB((tx) => listEngagements(tx, brand))).toEqual([]);
  });

  it("counts each engagement's own active efforts, and only its workspace's", async () => {
    const make = (name: string) =>
      inA((tx) => createEngagement(tx, { workspaceId: A, brandId: brand, name }));
    const big = await make("Count: many");
    const small = await make("Count: few");
    const empty = await make("Count: none");
    const effort = (name: string, engagementId: string | null) =>
      inA((tx) =>
        createEffort(tx, { workspaceId: A, brandId: brand, name, channel: "email", engagementId }),
      );
    for (let i = 0; i < 7; i++) await effort(`Many ${i}`, big);
    const archived = await effort("Many archived", big);
    await inA((tx) => setEffortStatus(tx, brand, [archived], "archived"));
    await effort("Few 1", small);
    await effort("Few 2", small);
    await effort("Unassigned", null);
    // Workspace B has an engagement of its own with efforts.
    const theirs = await inB(async (tx) => {
      const id = await createEngagement(tx, { workspaceId: B, brandId: brandB, name: "Count: B" });
      for (let i = 0; i < 3; i++) {
        await createEffort(tx, {
          workspaceId: B,
          brandId: brandB,
          name: `B ${i}`,
          channel: "email",
          engagementId: id,
        });
      }
      return id;
    });
    const counts = new Map(
      (await inA((tx) => listEngagements(tx, brand))).map((g) => [g.id, g.efforts]),
    );
    expect([counts.get(big), counts.get(small), counts.get(empty)]).toEqual([7, 2, 0]);
    expect(counts.has(theirs)).toBe(false);
    // B counts only its own, and sees none of A's engagements, even by A's brand id.
    expect(await inB((tx) => listEngagements(tx, brandB))).toMatchObject([
      { id: theirs, efforts: 3 },
    ]);
    expect(await inB((tx) => listEngagements(tx, brand))).toEqual([]);
    expect(await inA((tx) => listEngagements(tx, brandB))).toEqual([]);
  });

  it("assigns efforts to an engagement and back, never across brands", async () => {
    const eng = await inA((tx) =>
      createEngagement(tx, { workspaceId: A, brandId: brand, name: "Holiday" }),
    );
    const otherEng = await inA((tx) =>
      createEngagement(tx, { workspaceId: A, brandId: other, name: "Theirs" }),
    );
    const e = await discovered("BF prospecting", "bf-1");
    expect(
      (await inA((tx) => listEfforts(tx, brand, { engagementId: null }))).map((r) => r.id),
    ).toContain(e);
    await inA((tx) => assignEfforts(tx, brand, [e], eng));
    expect(await inA((tx) => listEfforts(tx, brand, { engagementId: eng }))).toMatchObject([
      { id: e, links: 1, engagementId: eng },
    ]);
    // The engagement counts its active efforts.
    const count = async () =>
      (await inA((tx) => listEngagements(tx, brand))).find((g) => g.id === eng)?.efforts;
    expect(await count()).toBe(1);
    await expect(inA((tx) => assignEfforts(tx, brand, [e], otherEng))).rejects.toThrow(
      GoalNotFoundError,
    );
    await expect(inA((tx) => assignEfforts(tx, other, [e], otherEng))).rejects.toThrow(
      GoalNotFoundError,
    );
    // An archived engagement takes no efforts.
    await inA((tx) => updateEngagement(tx, brand, eng, { status: "archived" }));
    await expect(inA((tx) => assignEfforts(tx, brand, [e], eng))).rejects.toThrow(GoalRuleError);
    await expect(
      inA((tx) =>
        createEffort(tx, {
          workspaceId: A,
          brandId: brand,
          name: "Late",
          channel: "email",
          engagementId: eng,
        }),
      ),
    ).rejects.toThrow(GoalRuleError);
    await inA((tx) => updateEngagement(tx, brand, eng, { status: "active" }));
    await inA((tx) => assignEfforts(tx, brand, [e], null));
    expect((await inA((tx) => listEfforts(tx, brand, { engagementId: eng }))).length).toBe(0);
    expect(await count()).toBe(0);
    // Workspace B can't touch it even with the right ids.
    await expect(inB((tx) => assignEfforts(tx, brand, [e], null))).rejects.toThrow(
      GoalNotFoundError,
    );
  });

  it("marks renames and date changes as a person's, and filters by dates", async () => {
    const e = await discovered("Old name", "rn-1");
    await inA(async (tx) => {
      await renameEffort(tx, brand, e, "New name");
      await setEffortDates(tx, brand, e, "2026-04-01", "2026-04-30");
    });
    const [row] = await inA((tx) => tx.select().from(efforts).where(eq(efforts.id, e)));
    expect(row).toMatchObject({ name: "New name", nameEdited: true, datesEdited: true });
    const inApril = await inA((tx) =>
      listEfforts(tx, brand, { activeFrom: "2026-04-15", activeTo: "2026-04-20" }),
    );
    expect(inApril.map((r) => r.id)).toContain(e);
    const inJune = await inA((tx) =>
      listEfforts(tx, brand, { activeFrom: "2026-06-01", activeTo: "2026-06-30" }),
    );
    expect(inJune.map((r) => r.id)).not.toContain(e);
  });

  it("merges by moving links and archiving the emptied efforts", async () => {
    const meta = await discovered("Promo on Meta", "promo-meta", {
      firstDay: "2026-04-01",
      lastDay: "2026-04-10",
    });
    const meta2 = await discovered("Promo retargeting", "promo-meta-2", {
      firstDay: "2026-04-05",
      lastDay: "2026-04-20",
    });
    const promo = await inA((tx) =>
      createEffort(tx, { workspaceId: A, brandId: brand, name: "Promo", channel: "other" }),
    );
    await inA((tx) => mergeEfforts(tx, brand, promo, [meta, meta2]));
    const rows = await inA((tx) => listEfforts(tx, brand));
    // Its dates now span both campaigns.
    expect(rows.find((r) => r.id === promo)).toMatchObject({
      links: 2,
      origin: "manual",
      startsOn: "2026-04-01",
      endsOn: "2026-04-20",
    });
    expect(rows.find((r) => r.id === meta)).toMatchObject({ links: 0, status: "archived" });
    // Marked, so removing a connection never deletes an effort a person built.
    const [marked] = await inA((tx) =>
      tx.select({ merged: efforts.merged }).from(efforts).where(eq(efforts.id, promo)),
    );
    expect(marked?.merged).toBe(true);
    // Into an archived effort: refused, so no live campaign ends up where nobody looks.
    const live = await discovered("Live", "promo-live");
    await expect(inA((tx) => mergeEfforts(tx, brand, meta, [live]))).rejects.toThrow(GoalRuleError);
    // Another brand's or another workspace's effort: not found.
    await expect(inA((tx) => mergeEfforts(tx, other, promo, [live]))).rejects.toThrow(
      GoalNotFoundError,
    );
    await expect(inB((tx) => mergeEfforts(tx, brand, promo, [live]))).rejects.toThrow(
      GoalNotFoundError,
    );
  });

  it("deletes only efforts with no campaigns", async () => {
    const linked = await discovered("Linked", "del-1");
    await expect(inA((tx) => deleteEffort(tx, brand, linked))).rejects.toThrow(GoalRuleError);
    await inA((tx) => setEffortStatus(tx, brand, [linked], "archived"));
    const empty = await inA((tx) =>
      createEffort(tx, { workspaceId: A, brandId: brand, name: "Empty", channel: "email" }),
    );
    for (const [run, brandId] of [
      [inB, brand],
      [inA, other],
    ] as const) {
      await expect(run((tx) => deleteEffort(tx, brandId, empty))).rejects.toThrow(
        GoalNotFoundError,
      );
    }
    await inA((tx) => deleteEffort(tx, brand, empty));
    expect((await inA((tx) => listEfforts(tx, brand))).map((r) => r.id)).not.toContain(empty);
    // An effort with targets keeps them: archive it instead.
    const targeted = await inA((tx) =>
      createEffort(tx, { workspaceId: A, brandId: brand, name: "Targeted", channel: "email" }),
    );
    await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        effortId: targeted,
        metricKey: "spend",
        rule: "stay_below",
        period: "month",
        value: "1",
        validFrom: "2026-01-01",
      }),
    );
    await expect(inA((tx) => deleteEffort(tx, brand, targeted))).rejects.toThrow(GoalRuleError);
  });

  it("refuses bad input in words, not database errors", async () => {
    for (const filter of [{ activeFrom: "soon" }, { activeTo: "2026-02-30" }]) {
      await expect(inA((tx) => listEfforts(tx, brand, filter))).rejects.toThrow(GoalRuleError);
    }
    expect(await inA((tx) => listEfforts(tx, brand, { limit: -1 }))).toHaveLength(1);
    const e = await inA((tx) =>
      createEffort(tx, { workspaceId: A, brandId: brand, name: "Rules", channel: "email" }),
    );
    const target = (over: { isPrimary?: boolean; period?: "month" | "quarter" } = {}) =>
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          effortId: e,
          metricKey: "clicks",
          rule: "reach",
          period: "month",
          value: "10",
          validFrom: "2026-01-01",
          ...over,
        }),
      );
    const first = await target({ isPrimary: true });
    await expect(target()).rejects.toThrow(GoalRuleError);
    // A source or a custom metric says whose revenue it reads (ADR 0042): no revenue scope beside it.
    for (const metricKey of ["revenue@meta-ads", "metric.mer"]) {
      await expect(
        inA((tx) =>
          createTarget(tx, {
            workspaceId: A,
            brandId: brand,
            effortId: e,
            metricKey,
            rule: "reach",
            period: "quarter",
            value: "10",
            validFrom: "2026-01-01",
            revenueScope: "attributed",
          }),
        ),
      ).rejects.toThrow(/no revenue scope/);
    }
    await expect(target({ period: "quarter", isPrimary: true })).rejects.toThrow(GoalRuleError);
    await expect(inA((tx) => setTargetValue(tx, brand, first, "1", "2026-02-30"))).rejects.toThrow(
      GoalRuleError,
    );
    // No such effort, or another brand's: not found. An archived one is closed to new targets.
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          effortId: randomUUID(),
          metricKey: "clicks",
          rule: "reach",
          period: "quarter",
          value: "10",
          validFrom: "2026-01-01",
        }),
      ),
    ).rejects.toThrow(GoalNotFoundError);
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: other,
          effortId: e,
          metricKey: "clicks",
          rule: "reach",
          period: "quarter",
          value: "10",
          validFrom: "2026-01-01",
        }),
      ),
    ).rejects.toThrow(GoalNotFoundError);
    const engagement = await inA((tx) =>
      createEngagement(tx, { workspaceId: A, brandId: brand, name: "Closed" }),
    );
    await inA((tx) => updateEngagement(tx, brand, engagement, { status: "archived" }));
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          engagementId: engagement,
          metricKey: "clicks",
          rule: "reach",
          period: "month",
          value: "10",
          validFrom: "2026-01-01",
        }),
      ),
    ).rejects.toThrow("archived engagement");
    await inA((tx) => setEffortStatus(tx, brand, [e], "archived"));
    await expect(target({ period: "quarter" })).rejects.toThrow("archived effort");
    await inA((tx) => setEffortStatus(tx, brand, [e], "active"));
    // Shown to the brand from the start: only with who did it, which is recorded.
    const shown = { period: "quarter" as const, visibility: "shared" as const };
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          effortId: e,
          metricKey: "clicks",
          rule: "reach",
          value: "10",
          validFrom: "2026-01-01",
          ...shown,
        }),
      ),
    ).rejects.toThrow("records who shared it");
    const sharedNow = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        effortId: e,
        metricKey: "clicks",
        rule: "reach",
        value: "10",
        validFrom: "2026-01-01",
        createdBy: user,
        ...shown,
      }),
    );
    const [row] = await inA((tx) => tx.select().from(targets).where(eq(targets.id, sharedNow)));
    expect(row).toMatchObject({ visibility: "shared", visibilityChangedBy: user });
    expect(row?.visibilityChangedAt).toBeInstanceOf(Date);
  });

  it("holds every change to its brand and workspace", async () => {
    const e = await discovered("Held", "held-1");
    const t = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        effortId: e,
        metricKey: "spend",
        rule: "stay_below",
        period: "month",
        value: "1",
        validFrom: "2026-01-01",
      }),
    );
    const changes = [
      (tx: ScopedTx, c: string) => renameEffort(tx, c, e, "x"),
      (tx: ScopedTx, c: string) => setEffortDates(tx, c, e, null, null),
      (tx: ScopedTx, c: string) => setTargetValue(tx, c, t, "2", "2026-02-01"),
      (tx: ScopedTx, c: string) => setTargetVisibility(tx, c, t, "shared", user),
      (tx: ScopedTx, c: string) => deleteTarget(tx, c, t),
    ];
    for (const change of changes) {
      await expect(inA((tx) => change(tx, other))).rejects.toThrow(GoalNotFoundError);
      await expect(inB((tx) => change(tx, brand))).rejects.toThrow(GoalNotFoundError);
    }
    expect(await inB((tx) => listEfforts(tx, brand))).toEqual([]);
    expect((await inA((tx) => listEfforts(tx, other))).map((r) => r.id)).not.toContain(e);
    // Nothing changed.
    const [row] = await inA((tx) => tx.select().from(efforts).where(eq(efforts.id, e)));
    expect(row).toMatchObject({ name: "Held", nameEdited: false });
    await inA((tx) => deleteTarget(tx, brand, t));
  });

  it("judges each day on the value in force then, and never shows a brand internal targets", async () => {
    const e = await discovered("Search", "t-1");
    const internal = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        effortId: e,
        metricKey: "spend",
        rule: "stay_below",
        period: "month",
        value: "5000",
        validFrom: "2026-01-01",
      }),
    );
    const shared = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        effortId: e,
        metricKey: "revenue",
        rule: "reach",
        period: "month",
        value: "20000",
        validFrom: "2026-01-01",
        visibility: "shared",
        createdBy: user,
        isPrimary: true,
      }),
    );
    await inA((tx) => setTargetValue(tx, brand, shared, "25000", "2026-03-01"));
    // The history, latest first, each value with the days it held.
    const history = [
      { value: "25000.000000", validFrom: "2026-03-01", validTo: null },
      { value: "20000.000000", validFrom: "2026-01-01", validTo: "2026-03-01" },
    ];
    const versions = (reader: "internal" | "shared", id = shared, of = brand) =>
      inA((tx) => listTargetVersions(tx, of, id, { reader }));
    expect(await versions("internal")).toEqual(history);
    expect(await versions("shared")).toEqual(history);
    // A brand reader gets no internal target's history, and no hint that it exists.
    expect(await versions("internal", internal)).toHaveLength(1);
    await expect(versions("shared", internal)).rejects.toThrow(GoalNotFoundError);
    // Nor does another brand's or workspace's reader.
    await expect(versions("internal", shared, other)).rejects.toThrow(GoalNotFoundError);
    await expect(
      inB((tx) => listTargetVersions(tx, brand, shared, { reader: "internal" })),
    ).rejects.toThrow(GoalNotFoundError);
    const on = (day: string, reader: "internal" | "shared") =>
      inA((tx) => listTargets(tx, brand, { reader, day, effortId: e }));
    expect((await on("2026-02-15", "internal")).map((t) => [t.metricKey, t.value])).toEqual([
      ["revenue", "20000.000000"],
      ["spend", "5000.000000"],
    ]);
    expect((await on("2026-03-15", "shared")).map((t) => [t.metricKey, t.value])).toEqual([
      ["revenue", "25000.000000"],
    ]);
    // Before every value set so far: the target starts earlier, and later values stay as they are.
    await inA((tx) => setTargetValue(tx, brand, shared, "15000", "2025-12-01"));
    expect((await on("2025-12-15", "shared")).map((t) => t.value)).toEqual(["15000.000000"]);
    expect((await on("2026-02-15", "shared")).map((t) => t.value)).toEqual(["20000.000000"]);
    // Between set values: refused, naming the latest value's day.
    await expect(inA((tx) => setTargetValue(tx, brand, shared, "1", "2026-02-01"))).rejects.toThrow(
      "from 2026-03-01",
    );
    // Changing an earlier value once a later one is set would rewrite history: refused.
    await expect(inA((tx) => setTargetValue(tx, brand, shared, "1", "2026-02-01"))).rejects.toThrow(
      GoalRuleError,
    );
    // Sharing is explicit and recorded; sharing again records nothing new.
    await inA((tx) => setTargetVisibility(tx, brand, internal, "shared", user));
    const recorded = async () => {
      const [row] = await inA((tx) => tx.select().from(targets).where(eq(targets.id, internal)));
      return row?.visibilityChangedAt?.getTime();
    };
    const first = await recorded();
    expect(first).toBeTypeOf("number");
    await inA((tx) => setTargetVisibility(tx, brand, internal, "shared", user));
    expect(await recorded()).toBe(first);
    expect((await on("2026-03-15", "shared")).map((t) => t.metricKey)).toEqual([
      "revenue",
      "spend",
    ]);
    // Another workspace reading this brand's targets gets nothing.
    expect(
      await inB((tx) => listTargets(tx, brand, { reader: "internal", day: "2026-03-15" })),
    ).toEqual([]);
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          metricKey: "spend",
          rule: "reach",
          period: "month",
          value: "1",
          validFrom: "2026-01-01",
        }),
      ),
    ).rejects.toThrow(GoalRuleError);
  });
});
