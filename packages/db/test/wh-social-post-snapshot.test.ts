// Post snapshots (migration 0107, ADR 0052): tenant isolation on wh.social_post_snapshot, one row
// per post and day read, an age that matches its publish day, counters null where a platform
// doesn't report them and never below 0, re-reads by delete and insert only, and the cascade when a
// connection goes.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  socialPostSnapshot,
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

const row = (ws: string, over: Partial<typeof socialPostSnapshot.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: page[ws] ?? "",
  accountId: "1001",
  postId: "1001_2001",
  date: "2026-02-10",
  publishedDate: "2026-02-03",
  ageDays: 7,
  sourceTz: TZ,
  views: 1200,
  reach: 800,
  likes: 40,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh social post snapshot", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_social_post_snapshot");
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
        await tx.execute(
          sql`select ensure_month_partitions('wh.social_post_snapshot'::regclass, '2026-02-01', '2026-06-30')`,
        );
        await tx.insert(socialPostSnapshot).values([
          row(ws),
          row(ws, { date: "2026-02-11", ageDays: 8 }),
          row(ws, {
            postId: "1001_2002",
            date: "2026-02-10",
            publishedDate: "2026-02-10",
            ageDays: 0,
          }),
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
      tx.selectDistinct({ ws: socialPostSnapshot.workspaceId }).from(socialPostSnapshot),
    );
    expect(rows).toEqual([{ ws: A }]);
    expect((await raw.query("select * from wh.social_post_snapshot")).rows).toEqual([]);
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (
        await asA((tx) =>
          tx.insert(socialPostSnapshot).values(row(B, { date: "2026-02-12", ageDays: 9 })),
        )
      )?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(socialPostSnapshot)
            .values(row(A, { connectionId: page[B] ?? "", date: "2026-02-12", ageDays: 9 })),
        )
      )?.code,
    ).toBe("23503");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(socialPostSnapshot)
        .where(eq(socialPostSnapshot.connectionId, page[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(B, (tx) => tx.select().from(socialPostSnapshot)),
    ).toHaveLength(3);
  });

  it("keeps one row per post and day read", async () => {
    expect((await asA((tx) => tx.insert(socialPostSnapshot).values(row(A))))?.code).toBe("23505");
    // The same post read on another day is its own row.
    expect(
      await asA((tx) =>
        tx.insert(socialPostSnapshot).values(row(A, { date: "2026-03-05", ageDays: 30 })),
      ),
    ).toBeUndefined();
  });

  it("keeps counters a platform doesn't report null, not 0", async () => {
    const [stored] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          views: socialPostSnapshot.views,
          impressions: socialPostSnapshot.impressions,
          saves: socialPostSnapshot.saves,
        })
        .from(socialPostSnapshot)
        .where(eq(socialPostSnapshot.date, "2026-02-10"))
        .limit(1),
    );
    expect(stored).toEqual({ views: 1200, impressions: null, saves: null });
  });

  it("re-reads by delete and insert: the app can't update a snapshot", async () => {
    expect(
      (await asA((tx) => tx.execute(sql`update wh.social_post_snapshot set run_id = run_id`)))
        ?.code,
    ).toBe("42501");
  });

  it("refuses rows the ADR doesn't allow", async () => {
    const bad: Partial<typeof socialPostSnapshot.$inferInsert>[] = [
      // An age that isn't the days from the publish day to the day read.
      { date: "2026-02-20", ageDays: 7 },
      // A day read before the post was published.
      { date: "2026-02-01", ageDays: -2 },
      // Counters below 0.
      { date: "2026-02-21", ageDays: 18, views: -1 },
      { date: "2026-02-22", ageDays: 19, reach: -1 },
      { date: "2026-02-23", ageDays: 20, saves: -1 },
      // The folded row of the capped re-cut is never a post.
      { postId: "(other)", date: "2026-02-24", ageDays: 21 },
      // A zone that isn't one.
      { sourceTz: "Mars/Olympus", date: "2026-02-25", ageDays: 22 },
      // No account.
      { accountId: "", date: "2026-02-26", ageDays: 23 },
    ];
    for (const over of bad) {
      expect(
        (await asA((tx) => tx.insert(socialPostSnapshot).values(row(A, over))))?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, page[B] ?? "")),
    );
    expect(
      await conn.tenant.withWorkspace(B, (tx) => tx.select().from(socialPostSnapshot)),
    ).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => tx.select().from(socialPostSnapshot)),
    ).toHaveLength(4);
  });
});
