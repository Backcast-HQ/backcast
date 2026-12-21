// Campaign changes (ADR 0053): a change log lands a change at a time, dated in the brand's zone, and
// a read finding none deletes nothing; a settings snapshot lands as read, and comparing it with the
// day before's makes "on or before" changes: always for platforms with no change log (TikTok and
// the later builds), and for Meta and Google only while their change log can't be read. Never who
// made a change. Ids are made up.
import { randomUUID } from "node:crypto";
import {
  adChangeEvents,
  brands,
  connect,
  connections,
  syncState,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

/** Each later build's platforms with no change log the connector reads (ADR 0053 item 12). */
const SNAPSHOT_ONLY = [
  "microsoft-ads",
  "linkedin-ads",
  "pinterest-ads",
  "snapchat-ads",
  "reddit-ads",
  "amazon-ads",
  "criteo",
];

const change = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-10",
  changedAt: "2026-03-11T03:30:00.000Z",
  eventId: "customers/1234567890/changeEvents/1~0~0#budget",
  level: "campaign",
  campaignId: "111",
  adGroupId: null,
  adId: null,
  changeKind: "budget",
  oldValue: "50",
  newValue: "80",
  ...over,
});
const setting = (date: string, over: Record<string, unknown> = {}) => ({
  date,
  level: "campaign",
  objectId: "1800000000000000001",
  campaignId: "1800000000000000001",
  status: "ENABLE",
  dailyBudget: "150",
  currency: "USD",
  bidStrategy: null,
  ...over,
});

describe("ad change mappings", () => {
  it("dates a logged change in the brand's zone, exact, and refuses kinds the ADR doesn't name", () => {
    const [row] = mappings.googleChangeLog.map(mappings.changeEventRecord.parse(change()), {
      workspaceId: "ws",
      connectionId: "conn",
      runId: "run",
      sourceTz: "America/Los_Angeles",
      reportTz: "America/Chicago",
    });
    // 03:30 UTC on the 11th is the 10th in Chicago.
    expect(row).toMatchObject({ reportDate: "2026-03-10", precision: "exact", origin: "log" });
    expect(mappings.changeEventRecord.safeParse(change({ changeKind: "audience" })).success).toBe(
      false,
    );
  });
});

describe.runIf(adminUrl)("ad change mappings, loaded", () => {
  const ws = randomUUID();
  const google = randomUUID();
  const meta = randomUUID();
  const tiktok = randomUUID();
  /** Platforms whose only campaign changes come from comparing their settings snapshots. */
  const snapshotOnly: Record<string, string> = Object.fromEntries(
    SNAPSHOT_ONLY.map((p) => [p, randomUUID()]),
  );
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const loadLog = async (provider: string, conn: string, rows: object[], groups: string[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: "change_events", key: ["eventId"], restateBy: "eventId" }],
    }).replaceGroups(conn, "change_events", "eventId", groups, rows as never);
    const load = mappings.groupLoaderFor(provider, "change_events");
    if (!load) throw new Error(provider);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "change_events",
      groups,
      runId: randomUUID(),
      sourceTz: "America/Los_Angeles",
      reportTz: "America/Chicago",
    });
  };
  const loadSettings = async (provider: string, conn: string, rows: object[], day: string) => {
    const window = { from: day, to: day };
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: "settings_snapshot", key: ["level", "objectId"] }],
    }).replaceWindow(conn, "settings_snapshot", window, rows as never);
    const load = mappings.windowLoaderFor(provider, "settings_snapshot");
    if (!load) throw new Error(provider);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "settings_snapshot",
      window,
      runId: randomUUID(),
      sourceTz: "America/Los_Angeles",
    });
  };
  const changes = (conn: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          day: adChangeEvents.reportDate,
          kind: adChangeEvents.changeKind,
          old: adChangeEvents.oldValue,
          new: adChangeEvents.newValue,
          precision: adChangeEvents.precision,
        })
        .from(adChangeEvents)
        .where(eq(adChangeEvents.connectionId, conn))
        .orderBy(asc(adChangeEvents.reportDate), asc(adChangeEvents.changeKind)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ad_changes");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "w", slug: "w" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "b",
        reportingTimeZone: "America/Chicago",
        reportingCurrency: "USD",
      });
      for (const [id, provider] of [
        [google, "google-ads"],
        [meta, "meta-ads"],
        [tiktok, "tiktok-ads"],
        ...Object.entries(snapshotOnly).map(([p, id]) => [id, p] as const),
      ]) {
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId: brand,
          provider,
          externalAccountId: provider,
          name: provider,
        });
      }
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lands a change log a change at a time, and a read finding none deletes nothing", async () => {
    const id = change().eventId;
    await loadLog("google-ads", google, [change()], [id]);
    await loadLog("google-ads", google, [], []);
    expect(await changes(google)).toEqual([
      { day: "2026-03-10", kind: "budget", old: "50", new: "80", precision: "exact" },
    ]);
  });

  it("compares TikTok's settings with the day before's, as changes on or before the day seen", async () => {
    await loadSettings("tiktok-ads", tiktok, [setting("2026-03-01")], "2026-03-01");
    // A missed day still compares with the latest before it.
    await loadSettings(
      "tiktok-ads",
      tiktok,
      [setting("2026-03-03", { status: "DISABLE", dailyBudget: "150.00" })],
      "2026-03-03",
    );
    await loadSettings(
      "tiktok-ads",
      tiktok,
      [setting("2026-03-04", { status: "DISABLE", dailyBudget: "200" })],
      "2026-03-04",
    );
    expect(await changes(tiktok)).toEqual([
      // 150 and 150.00 are the same budget: no change.
      {
        day: "2026-03-03",
        kind: "status",
        old: "ENABLE",
        new: "DISABLE",
        precision: "on_or_before",
      },
      { day: "2026-03-04", kind: "budget", old: "150", new: "200", precision: "on_or_before" },
    ]);
    // Re-reading a day rebuilds its changes, not adds to them.
    await loadSettings(
      "tiktok-ads",
      tiktok,
      [setting("2026-03-04", { status: "DISABLE", dailyBudget: "200" })],
      "2026-03-04",
    );
    expect(await changes(tiktok)).toHaveLength(2);
  });

  it.each(SNAPSHOT_ONLY)(
    "compares %s's settings with the day before's, with no change log to wait on",
    async (provider) => {
      const conn = snapshotOnly[provider] ?? "";
      const s = (date: string, over: Record<string, unknown> = {}) =>
        setting(date, { level: "ad_group", objectId: "42", campaignId: "41", ...over });
      await loadSettings(provider, conn, [s("2026-03-01", { bidStrategy: "A" })], "2026-03-01");
      await loadSettings(
        provider,
        conn,
        [s("2026-03-02", { bidStrategy: "B", dailyBudget: "150.0" })],
        "2026-03-02",
      );
      expect(await changes(conn)).toEqual([
        { day: "2026-03-02", kind: "bid", old: "A", new: "B", precision: "on_or_before" },
      ]);
    },
  );

  it("compares Google's settings only while its change log can't be read, so never both", async () => {
    const g = (date: string, over: Record<string, unknown> = {}) =>
      setting(date, {
        objectId: "20000000001",
        campaignId: "20000000001",
        status: "ENABLED",
        dailyBudget: "80",
        ...over,
      });
    // The connection's change log (the first test) reads: its snapshots aren't compared.
    await loadSettings("google-ads", google, [g("2026-03-01")], "2026-03-01");
    await loadSettings("google-ads", google, [g("2026-03-02", { status: "PAUSED" })], "2026-03-02");
    expect((await changes(google)).filter((r) => r.precision === "on_or_before")).toEqual([]);
    await c.tenant.withWorkspace(ws, (tx) =>
      tx.insert(syncState).values({
        workspaceId: ws,
        connectionId: google,
        stream: "change_events",
        cursor: JSON.stringify({ denied: ["change_event"] }),
      }),
    );
    await loadSettings(
      "google-ads",
      google,
      [g("2026-03-02", { status: "PAUSED", dailyBudget: "95.5" })],
      "2026-03-02",
    );
    expect((await changes(google)).filter((r) => r.precision === "on_or_before")).toEqual([
      {
        day: "2026-03-02",
        kind: "budget",
        old: "80",
        new: "95.5",
        precision: "on_or_before",
      },
      {
        day: "2026-03-02",
        kind: "status",
        old: "ENABLED",
        new: "PAUSED",
        precision: "on_or_before",
      },
    ]);
  });

  it("compares Meta's settings only while its activity log can't be read", async () => {
    await loadSettings("meta-ads", meta, [setting("2026-03-01")], "2026-03-01");
    await loadSettings(
      "meta-ads",
      meta,
      [setting("2026-03-02", { status: "PAUSED" })],
      "2026-03-02",
    );
    expect(await changes(meta)).toEqual([]);
    await c.tenant.withWorkspace(ws, (tx) =>
      tx.insert(syncState).values({
        workspaceId: ws,
        connectionId: meta,
        stream: "change_events",
        cursor: JSON.stringify({ denied: ["ads_read"] }),
      }),
    );
    await loadSettings(
      "meta-ads",
      meta,
      [setting("2026-03-02", { status: "PAUSED" })],
      "2026-03-02",
    );
    expect(await changes(meta)).toEqual([
      {
        day: "2026-03-02",
        kind: "status",
        old: "ENABLE",
        new: "PAUSED",
        precision: "on_or_before",
      },
    ]);
  });
});
