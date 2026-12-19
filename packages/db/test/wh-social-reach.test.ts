// Organic reach and Meta's columns (migration 0105, ADR 0046): tenant isolation on wh.social_reach,
// one row per account, period and last day, months ending on their last day, restatement by delete
// and insert only, the cascade when a connection goes, and the three new social_account_daily
// columns kept null where a platform doesn't report them, never below 0.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  socialAccountDaily,
  socialReach,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const page = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();
const TZ = "America/Los_Angeles";

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const row = (ws: string, over: Partial<typeof socialReach.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: page[ws] ?? "",
  accountId: "1001",
  period: "day" as const,
  date: "2026-02-10",
  sourceTz: TZ,
  reach: 1200,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh social reach", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_social_reach");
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
          id: page[ws] ?? "",
          brandId: brand,
          provider: "facebook-pages",
          externalAccountId: `${slug}-page`,
          name: slug,
        });
        for (const t of ["wh.social_reach", "wh.social_account_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-06-30')`,
          );
        }
        await tx
          .insert(socialReach)
          .values([
            row(ws),
            row(ws, { period: "week" }),
            row(ws, { period: "days_28" }),
            row(ws, { period: "month", date: "2026-02-28" }),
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
      tx.selectDistinct({ ws: socialReach.workspaceId }).from(socialReach),
    );
    expect(rows).toEqual([{ ws: A }]);
    expect((await raw.query("select * from wh.social_reach")).rows).toEqual([]);
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(socialReach).values(row(B, { date: "2026-02-11" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(socialReach)
            .values(row(A, { connectionId: page[B] ?? "", date: "2026-02-11" })),
        )
      )?.code,
    ).toBe("23503");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(socialReach)
        .where(eq(socialReach.connectionId, page[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(socialReach))).toHaveLength(
      4,
    );
  });

  it("keeps one row per account, period and last day", async () => {
    expect((await asA((tx) => tx.insert(socialReach).values(row(A))))?.code).toBe("23505");
    // Another account on the same connection, or another period ending the same day, is its own.
    expect(
      await asA((tx) =>
        tx
          .insert(socialReach)
          .values([row(A, { accountId: "1002" }), row(A, { period: "week", date: "2026-02-11" })]),
      ),
    ).toBeUndefined();
  });

  it("restates by delete and insert: the app can't update a period", async () => {
    expect(
      (await asA((tx) => tx.execute(sql`update wh.social_reach set run_id = run_id`)))?.code,
    ).toBe("42501");
  });

  it("refuses periods the ADR doesn't allow", async () => {
    const bad: Partial<typeof socialReach.$inferInsert>[] = [
      // A month that doesn't end on its last day.
      { period: "month", date: "2026-02-27" },
      // A period Backcast doesn't store.
      { period: "lifetime" as "day", date: "2026-02-12" },
      // Negative reach.
      { reach: -1, date: "2026-02-13" },
      // A zone that isn't one.
      { sourceTz: "Mars/Olympus", date: "2026-02-14" },
      // No account.
      { accountId: "", date: "2026-02-15" },
    ];
    for (const over of bad) {
      expect(
        (await asA((tx) => tx.insert(socialReach).values(row(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("keeps views, saves and the platform's engagements null where not reported, never below 0", async () => {
    const day = (over: Partial<typeof socialAccountDaily.$inferInsert>) => ({
      workspaceId: A,
      connectionId: page[A] ?? "",
      date: "2026-03-02",
      accountId: "1001",
      sourceTz: TZ,
      runId: run,
      ...over,
    });
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(socialAccountDaily).values(day({ views: 900, platformEngagements: 40 })),
    );
    const [stored] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          views: socialAccountDaily.views,
          saves: socialAccountDaily.saves,
          platformEngagements: socialAccountDaily.platformEngagements,
          impressions: socialAccountDaily.impressions,
        })
        .from(socialAccountDaily),
    );
    expect(stored).toEqual({ views: 900, saves: null, platformEngagements: 40, impressions: null });
    for (const over of [{ views: -1 }, { saves: -1 }, { platformEngagements: -1 }]) {
      expect(
        (
          await asA((tx) =>
            tx.insert(socialAccountDaily).values(day({ date: "2026-03-03", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, page[B] ?? "")),
    );
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(socialReach))).toEqual([]);
    expect(await conn.tenant.withWorkspace(A, (tx) => tx.select().from(socialReach))).toHaveLength(
      6,
    );
  });
});
