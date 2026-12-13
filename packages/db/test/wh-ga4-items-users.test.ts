// GA4's items and users (migration 0066, ADR 0033): tenant isolation on each new table, the folded
// item row, users dated on their period's first day, and one whole-property row (a null channel
// group) per period.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  webItemDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ga4 = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

const TABLES = [
  "wh.web_item_daily",
  "wh.web_users_daily",
  "wh.web_users_weekly",
  "wh.web_users_monthly",
];

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const fact = (workspaceId: string, date = "2026-01-05") => ({
  workspaceId,
  connectionId: ga4[workspaceId] ?? "",
  date,
  sourceTz: "America/Chicago",
  runId: run,
});
const item = (workspaceId: string, over: Partial<typeof webItemDaily.$inferInsert> = {}) => ({
  ...fact(workspaceId),
  itemId: "SKU-1",
  itemName: "Blue mug",
  itemBrand: "Fixture Goods",
  itemCategory: "Kitchen",
  folded: false,
  currency: "USD",
  itemsViewed: 100,
  itemsAddedToCart: 10,
  itemsCheckedOut: 5,
  itemsPurchased: 4,
  itemRevenue: "72.00",
  ...over,
});
const users = (
  workspaceId: string,
  date: string,
  channelGroup: string | null,
  activeUsers = 50,
) => ({
  ...fact(workspaceId, date),
  channelGroup,
  activeUsers,
  totalUsers: activeUsers + 2,
  returningUsers: Math.floor(activeUsers / 3),
});

describe.runIf(adminUrl)("wh GA4 items and users", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ga4_items_users");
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
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: ga4[ws] ?? "",
          brandId: brand,
          provider: "ga4",
          externalAccountId: `${slug}-ga4`,
          name: slug,
        });
        for (const table of TABLES) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-02-28')`,
          );
        }
        await tx.insert(webItemDaily).values(item(ws));
        await tx
          .insert(webUsersDaily)
          .values([users(ws, "2026-01-05", "Organic Search"), users(ws, "2026-01-05", null, 60)]);
        await tx.insert(webUsersWeekly).values(users(ws, "2026-01-05", null, 200));
        await tx.insert(webUsersMonthly).values(users(ws, "2026-01-01", null, 700));
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of TABLES) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(sql`select distinct workspace_id from ${sql.raw(table)}`),
      );
      expect(rows.rows, table).toEqual([{ workspace_id: A }]);
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace, or onto its connection", async () => {
    for (const write of [
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(webItemDaily).values(item(B, { itemId: "SKU-2" })),
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(webUsersWeekly).values(users(B, "2026-01-12", null)),
    ]) {
      expect((await asA(write))?.code).toBe("42501");
    }
    expect(
      (
        await asA((tx) =>
          tx.insert(webUsersDaily).values({
            ...users(A, "2026-01-06", null),
            connectionId: ga4[B] ?? "",
          }),
        )
      )?.code,
    ).toBe("23503");
  });

  it("keeps (other) for the folded item alone", async () => {
    expect(
      (await asA((tx) => tx.insert(webItemDaily).values(item(A, { itemId: "(other)" }))))?.code,
    ).toBe("23514");
    expect(
      (await asA((tx) => tx.insert(webItemDaily).values(item(A, { folded: true }))))?.code,
    ).toBe("23514");
    expect(
      await asA((tx) =>
        tx.insert(webItemDaily).values(
          item(A, {
            itemId: "(other)",
            itemName: "(other)",
            itemBrand: "(other)",
            itemCategory: "(other)",
            folded: true,
          }),
        ),
      ),
    ).toBeUndefined();
  });

  it("dates a week on its Monday and a month on its 1st", async () => {
    expect(
      (await asA((tx) => tx.insert(webUsersWeekly).values(users(A, "2026-01-07", null))))?.code,
    ).toBe("23514");
    expect(
      (await asA((tx) => tx.insert(webUsersMonthly).values(users(A, "2026-02-02", null))))?.code,
    ).toBe("23514");
    expect(
      await asA((tx) => tx.insert(webUsersMonthly).values(users(A, "2026-02-01", null))),
    ).toBeUndefined();
  });

  it("holds one whole-property row per period: a second null channel group is a duplicate", async () => {
    expect(
      (await asA((tx) => tx.insert(webUsersDaily).values(users(A, "2026-01-05", null))))?.code,
    ).toBe("23505");
    expect(
      (await asA((tx) => tx.insert(webUsersDaily).values(users(A, "2026-01-05", "Organic Search"))))
        ?.code,
    ).toBe("23505");
  });
});
