// Reach at the platform's period (migration 0068, ADR 0035): tenant isolation, one row per
// connection, period, start and campaign with the account row (no campaign) counted once, weeks
// starting on Monday and months on the 1st, and restatement by delete and insert only.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adReach,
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
const meta = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const row = (ws: string, over: Partial<typeof adReach.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: meta[ws] ?? "",
  period: "week" as const,
  // A Monday.
  date: "2026-02-02",
  campaignId: "c1",
  sourceTz: "America/Chicago",
  reach: 1200,
  impressions: 3000,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh ad reach", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ad_reach");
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
          id: meta[ws] ?? "",
          brandId: brand,
          provider: "meta-ads",
          externalAccountId: `${slug}-meta`,
          name: slug,
        });
        await tx.execute(
          sql`select ensure_month_partitions('wh.ad_reach'::regclass, '2026-02-01', '2026-06-30')`,
        );
        await tx
          .insert(adReach)
          .values([
            row(ws),
            row(ws, { campaignId: null }),
            row(ws, { period: "month", date: "2026-02-01" }),
          ]);
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx.selectDistinct({ ws: adReach.workspaceId }).from(adReach),
    );
    expect(rows).toEqual([{ ws: A }]);
    expect((await raw.query("select * from wh.ad_reach")).rows).toEqual([]);
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect((await asA((tx) => tx.insert(adReach).values(row(B, { campaignId: "c2" }))))?.code).toBe(
      "42501",
    );
    expect(
      (
        await asA((tx) =>
          tx.insert(adReach).values(row(A, { connectionId: meta[B] ?? "", campaignId: "c2" })),
        )
      )?.code,
    ).toBe("23503");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(adReach)
        .where(eq(adReach.connectionId, meta[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(adReach))).toHaveLength(3);
  });

  it("keeps one row per period and campaign, the account row counted once", async () => {
    expect((await asA((tx) => tx.insert(adReach).values(row(A))))?.code).toBe("23505");
    expect((await asA((tx) => tx.insert(adReach).values(row(A, { campaignId: null }))))?.code).toBe(
      "23505",
    );
    // The same start as a month and as a week are different rows (a Monday the 1st).
    expect(
      await asA((tx) =>
        tx
          .insert(adReach)
          .values([
            row(A, { period: "week", date: "2026-06-01" }),
            row(A, { period: "month", date: "2026-06-01" }),
          ]),
      ),
    ).toBeUndefined();
  });

  it("restates by delete and insert: the app can't update a period", async () => {
    expect((await asA((tx) => tx.execute(sql`update wh.ad_reach set run_id = run_id`)))?.code).toBe(
      "42501",
    );
  });

  it("refuses periods the ADR doesn't allow", async () => {
    const bad: Partial<typeof adReach.$inferInsert>[] = [
      // A week that doesn't start on a Monday.
      { date: "2026-02-03", campaignId: "c3" },
      // A month that doesn't start on the 1st.
      { period: "month", date: "2026-02-02", campaignId: "c3" },
      // A day is no period here.
      { period: "day" as "week", campaignId: "c3" },
      // Negative reach.
      { reach: -1, campaignId: "c3" },
      // A zone that isn't one.
      { sourceTz: "Mars/Olympus", campaignId: "c3" },
    ];
    for (const over of bad) {
      expect(
        (await asA((tx) => tx.insert(adReach).values(row(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });
});
