// Campaign changes and settings snapshots (migration 0109, ADR 0053): tenant isolation on
// wh.ad_change_events and wh.ad_settings_snapshot, a change's day exact only from a change log,
// the kinds and levels the ADR names, no updates by the app, and the cascade when a connection goes.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adChangeEvents,
  adSettingsSnapshot,
  brands,
  connect,
  connections,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ads = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const change = (ws: string, over: Partial<typeof adChangeEvents.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: ads[ws] ?? "",
  eventId: "customers/1234567890/changeEvents/1",
  changedAt: new Date("2026-03-10T15:00:00Z"),
  reportDate: "2026-03-10",
  reportTz: "America/Chicago",
  precision: "exact" as const,
  origin: "log" as const,
  level: "campaign" as const,
  campaignId: "111",
  changeKind: "budget" as const,
  oldValue: "50",
  newValue: "80",
  runId: run,
  ...over,
});
const setting = (ws: string, over: Partial<typeof adSettingsSnapshot.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: ads[ws] ?? "",
  date: "2026-03-10",
  level: "campaign" as const,
  objectId: "111",
  campaignId: "111",
  sourceTz: "America/Los_Angeles",
  status: "ENABLE",
  dailyBudget: "50",
  currency: "USD",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh ad change events and settings snapshots", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ad_change_events");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Chicago",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: ads[ws] ?? "",
          brandId: brand,
          provider: "google-ads",
          externalAccountId: `${slug}-ads`,
          name: slug,
        });
        for (const t of ["wh.ad_change_events", "wh.ad_settings_snapshot"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx.insert(adChangeEvents).values(change(ws));
        await tx.insert(adSettingsSnapshot).values(setting(ws));
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of [adChangeEvents, adSettingsSnapshot]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    expect((await raw.query("select * from wh.ad_change_events")).rows).toEqual([]);
    expect((await raw.query("select * from wh.ad_settings_snapshot")).rows).toEqual([]);
  });

  it("refuses writes into another workspace", async () => {
    expect(
      (await asA((tx) => tx.insert(adChangeEvents).values(change(B, { eventId: "x" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(adSettingsSnapshot)
            .values(setting(A, { connectionId: ads[B] ?? "", date: "2026-03-11" })),
        )
      )?.code,
    ).toBe("23503");
  });

  it("keeps a change exact only from a change log, and refuses what the ADR doesn't allow", async () => {
    // Seen by comparing snapshots: no time, on or before its day.
    expect(
      await asA((tx) =>
        tx.insert(adChangeEvents).values(
          change(A, {
            eventId: "snapshot:campaign:111:status:2026-03-11",
            changedAt: null,
            reportDate: "2026-03-11",
            precision: "on_or_before",
            origin: "snapshot",
            changeKind: "status",
          }),
        ),
      ),
    ).toBeUndefined();
    const bad: Partial<typeof adChangeEvents.$inferInsert>[] = [
      { eventId: "e1", changedAt: null },
      { eventId: "e2", precision: "on_or_before" },
      { eventId: "e3", changeKind: "audience" as "other" },
      { eventId: "e4", level: "keyword" as "ad" },
      { eventId: "e5", oldValue: "x".repeat(501) },
      { eventId: "" },
    ];
    for (const over of bad) {
      expect(
        (await asA((tx) => tx.insert(adChangeEvents).values(change(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    expect(
      (
        await asA((tx) =>
          tx.insert(adSettingsSnapshot).values(setting(A, { date: "2026-03-12", currency: null })),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (await asA((tx) => tx.execute(sql`update wh.ad_change_events set run_id = run_id`)))?.code,
    ).toBe("42501");
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, ads[B] ?? "")),
    );
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(adChangeEvents))).toEqual(
      [],
    );
    expect(
      await conn.tenant.withWorkspace(B, (tx) => tx.select().from(adSettingsSnapshot)),
    ).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => tx.select().from(adChangeEvents)),
    ).toHaveLength(2);
  });
});
