// Managing engagements, efforts and targets (ADR 0011): every call is held to its client and its
// workspace; merges never lose history; a client-facing reader never gets an internal target.
import { randomUUID } from "node:crypto";
import {
  clients,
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
const client = randomUUID();
const other = randomUUID();
const clientB = randomUUID();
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
        clientId: client,
        name,
        channel: "paid_social",
        origin: "discovered",
      });
      await tx.insert(effortLinks).values({
        workspaceId: A,
        clientId: client,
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
      await tx.insert(clients).values([store(A, client), store(A, other)]);
      await tx.insert(memberships).values({ workspaceId: A, userId: user, role: "owner" });
      await tx.insert(connections).values({
        workspaceId: A,
        id: conn,
        clientId: client,
        provider: "meta-ads",
        externalAccountId: "act_1",
        name: "Meta",
      });
    });
    await inB(async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "gm-b" });
      await tx.insert(clients).values(store(B, clientB));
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
        clientId: client,
        name: "  Spring launch ",
        startsOn: "2026-03-01",
        endsOn: "2026-05-31",
      }),
    );
    expect(await inA((tx) => listEngagements(tx, client))).toEqual([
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
      inA((tx) => updateEngagement(tx, client, id, { endsOn: "2026-02-01" })),
    ).rejects.toThrow(GoalRuleError);
    // Another client's id for this engagement: not found.
    await expect(inA((tx) => updateEngagement(tx, other, id, { name: "x" }))).rejects.toThrow(
      GoalNotFoundError,
    );
    // Another workspace sees none of it.
    expect(await inB((tx) => listEngagements(tx, client))).toEqual([]);
  });

  it("assigns efforts to an engagement and back, never across clients", async () => {
    const eng = await inA((tx) =>
      createEngagement(tx, { workspaceId: A, clientId: client, name: "Holiday" }),
    );
    const otherEng = await inA((tx) =>
      createEngagement(tx, { workspaceId: A, clientId: other, name: "Theirs" }),
    );
    const e = await discovered("BF prospecting", "bf-1");
    expect(
      (await inA((tx) => listEfforts(tx, client, { engagementId: null }))).map((r) => r.id),
    ).toContain(e);
    await inA((tx) => assignEfforts(tx, client, [e], eng));
    expect(await inA((tx) => listEfforts(tx, client, { engagementId: eng }))).toMatchObject([
      { id: e, links: 1, engagementId: eng },
    ]);
    await expect(inA((tx) => assignEfforts(tx, client, [e], otherEng))).rejects.toThrow(
      GoalNotFoundError,
    );
    await expect(inA((tx) => assignEfforts(tx, other, [e], otherEng))).rejects.toThrow(
      GoalNotFoundError,
    );
    // An archived engagement takes no efforts.
    await inA((tx) => updateEngagement(tx, client, eng, { status: "archived" }));
    await expect(inA((tx) => assignEfforts(tx, client, [e], eng))).rejects.toThrow(GoalRuleError);
    await expect(
      inA((tx) =>
        createEffort(tx, {
          workspaceId: A,
          clientId: client,
          name: "Late",
          channel: "email",
          engagementId: eng,
        }),
      ),
    ).rejects.toThrow(GoalRuleError);
    await inA((tx) => updateEngagement(tx, client, eng, { status: "active" }));
    await inA((tx) => assignEfforts(tx, client, [e], null));
    expect((await inA((tx) => listEfforts(tx, client, { engagementId: eng }))).length).toBe(0);
    // Workspace B can't touch it even with the right ids.
    await expect(inB((tx) => assignEfforts(tx, client, [e], null))).rejects.toThrow(
      GoalNotFoundError,
    );
  });

  it("marks renames and date changes as a person's, and filters by dates", async () => {
    const e = await discovered("Old name", "rn-1");
    await inA(async (tx) => {
      await renameEffort(tx, client, e, "New name");
      await setEffortDates(tx, client, e, "2026-04-01", "2026-04-30");
    });
    const [row] = await inA((tx) => tx.select().from(efforts).where(eq(efforts.id, e)));
    expect(row).toMatchObject({ name: "New name", nameEdited: true, datesEdited: true });
    const inApril = await inA((tx) =>
      listEfforts(tx, client, { activeFrom: "2026-04-15", activeTo: "2026-04-20" }),
    );
    expect(inApril.map((r) => r.id)).toContain(e);
    const inJune = await inA((tx) =>
      listEfforts(tx, client, { activeFrom: "2026-06-01", activeTo: "2026-06-30" }),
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
      createEffort(tx, { workspaceId: A, clientId: client, name: "Promo", channel: "other" }),
    );
    await inA((tx) => mergeEfforts(tx, client, promo, [meta, meta2]));
    const rows = await inA((tx) => listEfforts(tx, client));
    // Its dates now span both campaigns.
    expect(rows.find((r) => r.id === promo)).toMatchObject({
      links: 2,
      origin: "manual",
      startsOn: "2026-04-01",
      endsOn: "2026-04-20",
    });
    expect(rows.find((r) => r.id === meta)).toMatchObject({ links: 0, status: "archived" });
    // Into an archived effort: refused, so no live campaign ends up where nobody looks.
    const live = await discovered("Live", "promo-live");
    await expect(inA((tx) => mergeEfforts(tx, client, meta, [live]))).rejects.toThrow(
      GoalRuleError,
    );
    // Another client's or another workspace's effort: not found.
    await expect(inA((tx) => mergeEfforts(tx, other, promo, [live]))).rejects.toThrow(
      GoalNotFoundError,
    );
    await expect(inB((tx) => mergeEfforts(tx, client, promo, [live]))).rejects.toThrow(
      GoalNotFoundError,
    );
  });

  it("deletes only efforts with no campaigns", async () => {
    const linked = await discovered("Linked", "del-1");
    await expect(inA((tx) => deleteEffort(tx, client, linked))).rejects.toThrow(GoalRuleError);
    await inA((tx) => setEffortStatus(tx, client, [linked], "archived"));
    const empty = await inA((tx) =>
      createEffort(tx, { workspaceId: A, clientId: client, name: "Empty", channel: "email" }),
    );
    for (const [run, clientId] of [
      [inB, client],
      [inA, other],
    ] as const) {
      await expect(run((tx) => deleteEffort(tx, clientId, empty))).rejects.toThrow(
        GoalNotFoundError,
      );
    }
    await inA((tx) => deleteEffort(tx, client, empty));
    expect((await inA((tx) => listEfforts(tx, client))).map((r) => r.id)).not.toContain(empty);
    // An effort with targets keeps them: archive it instead.
    const targeted = await inA((tx) =>
      createEffort(tx, { workspaceId: A, clientId: client, name: "Targeted", channel: "email" }),
    );
    await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        clientId: client,
        effortId: targeted,
        metricKey: "spend",
        rule: "stay_below",
        period: "month",
        value: "1",
        validFrom: "2026-01-01",
      }),
    );
    await expect(inA((tx) => deleteEffort(tx, client, targeted))).rejects.toThrow(GoalRuleError);
  });

  it("refuses bad input in words, not database errors", async () => {
    for (const filter of [{ activeFrom: "soon" }, { activeTo: "2026-02-30" }]) {
      await expect(inA((tx) => listEfforts(tx, client, filter))).rejects.toThrow(GoalRuleError);
    }
    expect(await inA((tx) => listEfforts(tx, client, { limit: -1 }))).toHaveLength(1);
    const e = await inA((tx) =>
      createEffort(tx, { workspaceId: A, clientId: client, name: "Rules", channel: "email" }),
    );
    const target = (over: { isPrimary?: boolean; period?: "month" | "quarter" } = {}) =>
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          clientId: client,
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
    await expect(target({ period: "quarter", isPrimary: true })).rejects.toThrow(GoalRuleError);
    await expect(inA((tx) => setTargetValue(tx, client, first, "1", "2026-02-30"))).rejects.toThrow(
      GoalRuleError,
    );
    // No such effort, or another client's: not found. An archived one is closed to new targets.
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          clientId: client,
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
          clientId: other,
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
      createEngagement(tx, { workspaceId: A, clientId: client, name: "Closed" }),
    );
    await inA((tx) => updateEngagement(tx, client, engagement, { status: "archived" }));
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          clientId: client,
          engagementId: engagement,
          metricKey: "clicks",
          rule: "reach",
          period: "month",
          value: "10",
          validFrom: "2026-01-01",
        }),
      ),
    ).rejects.toThrow("archived engagement");
    await inA((tx) => setEffortStatus(tx, client, [e], "archived"));
    await expect(target({ period: "quarter" })).rejects.toThrow("archived effort");
    await inA((tx) => setEffortStatus(tx, client, [e], "active"));
    // Shown to the client from the start: only with who did it, which is recorded.
    const shown = { period: "quarter" as const, visibility: "client" as const };
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          clientId: client,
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
        clientId: client,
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
    expect(row).toMatchObject({ visibility: "client", visibilityChangedBy: user });
    expect(row?.visibilityChangedAt).toBeInstanceOf(Date);
  });

  it("holds every change to its client and workspace", async () => {
    const e = await discovered("Held", "held-1");
    const t = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        clientId: client,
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
      (tx: ScopedTx, c: string) => setTargetVisibility(tx, c, t, "client", user),
      (tx: ScopedTx, c: string) => deleteTarget(tx, c, t),
    ];
    for (const change of changes) {
      await expect(inA((tx) => change(tx, other))).rejects.toThrow(GoalNotFoundError);
      await expect(inB((tx) => change(tx, client))).rejects.toThrow(GoalNotFoundError);
    }
    expect(await inB((tx) => listEfforts(tx, client))).toEqual([]);
    expect((await inA((tx) => listEfforts(tx, other))).map((r) => r.id)).not.toContain(e);
    // Nothing changed.
    const [row] = await inA((tx) => tx.select().from(efforts).where(eq(efforts.id, e)));
    expect(row).toMatchObject({ name: "Held", nameEdited: false });
    await inA((tx) => deleteTarget(tx, client, t));
  });

  it("judges each day on the value in force then, and never shows a client internal targets", async () => {
    const e = await discovered("Search", "t-1");
    const internal = await inA((tx) =>
      createTarget(tx, {
        workspaceId: A,
        clientId: client,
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
        clientId: client,
        effortId: e,
        metricKey: "revenue",
        rule: "reach",
        period: "month",
        value: "20000",
        validFrom: "2026-01-01",
        visibility: "client",
        createdBy: user,
        isPrimary: true,
      }),
    );
    await inA((tx) => setTargetValue(tx, client, shared, "25000", "2026-03-01"));
    // The history, latest first, each value with the days it held.
    const history = [
      { value: "25000.000000", validFrom: "2026-03-01", validTo: null },
      { value: "20000.000000", validFrom: "2026-01-01", validTo: "2026-03-01" },
    ];
    const versions = (reader: "internal" | "client", id = shared, of = client) =>
      inA((tx) => listTargetVersions(tx, of, id, { reader }));
    expect(await versions("internal")).toEqual(history);
    expect(await versions("client")).toEqual(history);
    // A client reader gets no internal target's history, and no hint that it exists.
    expect(await versions("internal", internal)).toHaveLength(1);
    await expect(versions("client", internal)).rejects.toThrow(GoalNotFoundError);
    // Nor does another client's or workspace's reader.
    await expect(versions("internal", shared, other)).rejects.toThrow(GoalNotFoundError);
    await expect(
      inB((tx) => listTargetVersions(tx, client, shared, { reader: "internal" })),
    ).rejects.toThrow(GoalNotFoundError);
    const on = (day: string, reader: "internal" | "client") =>
      inA((tx) => listTargets(tx, client, { reader, day, effortId: e }));
    expect((await on("2026-02-15", "internal")).map((t) => [t.metricKey, t.value])).toEqual([
      ["revenue", "20000.000000"],
      ["spend", "5000.000000"],
    ]);
    expect((await on("2026-03-15", "client")).map((t) => [t.metricKey, t.value])).toEqual([
      ["revenue", "25000.000000"],
    ]);
    // Before every value set so far: the target starts earlier, and later values stay as they are.
    await inA((tx) => setTargetValue(tx, client, shared, "15000", "2025-12-01"));
    expect((await on("2025-12-15", "client")).map((t) => t.value)).toEqual(["15000.000000"]);
    expect((await on("2026-02-15", "client")).map((t) => t.value)).toEqual(["20000.000000"]);
    // Between set values: refused, naming the latest value's day.
    await expect(
      inA((tx) => setTargetValue(tx, client, shared, "1", "2026-02-01")),
    ).rejects.toThrow("from 2026-03-01");
    // Changing an earlier value once a later one is set would rewrite history: refused.
    await expect(
      inA((tx) => setTargetValue(tx, client, shared, "1", "2026-02-01")),
    ).rejects.toThrow(GoalRuleError);
    // Sharing is explicit and recorded; sharing again records nothing new.
    await inA((tx) => setTargetVisibility(tx, client, internal, "client", user));
    const recorded = async () => {
      const [row] = await inA((tx) => tx.select().from(targets).where(eq(targets.id, internal)));
      return row?.visibilityChangedAt?.getTime();
    };
    const first = await recorded();
    expect(first).toBeTypeOf("number");
    await inA((tx) => setTargetVisibility(tx, client, internal, "client", user));
    expect(await recorded()).toBe(first);
    expect((await on("2026-03-15", "client")).map((t) => t.metricKey)).toEqual([
      "revenue",
      "spend",
    ]);
    // Another workspace reading this client's targets gets nothing.
    expect(
      await inB((tx) => listTargets(tx, client, { reader: "internal", day: "2026-03-15" })),
    ).toEqual([]);
    await expect(
      inA((tx) =>
        createTarget(tx, {
          workspaceId: A,
          clientId: client,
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
