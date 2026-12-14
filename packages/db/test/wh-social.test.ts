// Organic social (migrations 0071 and 0072, ADR 0022): tenant isolation on all six tables, nulls kept as no
// data, `(other)` folded and allowed below zero, the checks on everything else, restatement by
// delete and insert only, and the cascade when a connection goes.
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
  socialAccounts,
  socialAccountSnapshot,
  socialPostDaily,
  socialPosts,
  socialTrafficDaily,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const yt = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();
const TZ = "America/Los_Angeles";
const CHANNEL = "UCaaaaaaaaaaaaaaaaaaaaaa";

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const daily = (ws: string, over: Partial<typeof socialAccountDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: yt[ws] ?? "",
  date: "2026-03-02",
  accountId: CHANNEL,
  sourceTz: TZ,
  videoViews: 1200,
  watchMinutes: "3456.5",
  likes: 40,
  comments: 6,
  shares: 3,
  followersGained: 12,
  followersLost: 2,
  runId: run,
  ...over,
});

const post = (ws: string, over: Partial<typeof socialPostDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: yt[ws] ?? "",
  date: "2026-03-02",
  accountId: CHANNEL,
  postId: "vid00000001",
  folded: false,
  sourceTz: TZ,
  videoViews: 900,
  watchMinutes: "2000",
  runId: run,
  ...over,
});

const traffic = (ws: string, over: Partial<typeof socialTrafficDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: yt[ws] ?? "",
  date: "2026-03-02",
  accountId: CHANNEL,
  trafficSource: "yt_search",
  contentType: "video",
  sourceTz: TZ,
  videoViews: 700,
  watchMinutes: "2100.5",
  runId: run,
  ...over,
});

const snapshot = (ws: string, over: Partial<typeof socialAccountSnapshot.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: yt[ws] ?? "",
  date: "2026-03-02",
  accountId: CHANNEL,
  sourceTz: TZ,
  followers: 12300,
  posts: 210,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh organic social", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_social");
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
          id: yt[ws] ?? "",
          brandId: brand,
          provider: "youtube",
          externalAccountId: `${slug}-channel`,
          name: slug,
        });
        for (const t of [
          "wh.social_account_daily",
          "wh.social_post_daily",
          "wh.social_account_snapshot",
          "wh.social_traffic_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-04-30')`,
          );
        }
        await tx.insert(socialAccounts).values({
          workspaceId: ws,
          connectionId: yt[ws] ?? "",
          accountId: CHANNEL,
          name: `${slug} channel`,
          handle: `@${slug}`,
        });
        await tx.insert(socialPosts).values({
          workspaceId: ws,
          connectionId: yt[ws] ?? "",
          postId: "vid00000001",
          accountId: CHANNEL,
          title: "A video",
          publishedAt: "2026-02-20T17:00:00Z",
          format: "video",
          durationSeconds: 640,
        });
        await tx.insert(socialAccountDaily).values(daily(ws));
        await tx
          .insert(socialPostDaily)
          .values([
            post(ws),
            post(ws, { postId: "(other)", folded: true, videoViews: 300, watchMinutes: "1456.5" }),
          ]);
        await tx.insert(socialAccountSnapshot).values(snapshot(ws));
        await tx
          .insert(socialTrafficDaily)
          .values([traffic(ws), traffic(ws, { trafficSource: "suggested", contentType: "short" })]);
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  const tables = [
    socialAccounts,
    socialPosts,
    socialAccountDaily,
    socialPostDaily,
    socialAccountSnapshot,
    socialTrafficDaily,
  ] as const;

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of tables) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    for (const name of [
      "social_accounts",
      "social_posts",
      "social_account_daily",
      "social_post_daily",
      "social_account_snapshot",
      "social_traffic_daily",
    ]) {
      expect((await raw.query(`select * from wh.${name}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace or its connection, and leaves its rows alone", async () => {
    const other = { date: "2026-03-03" };
    expect((await asA((tx) => tx.insert(socialAccountDaily).values(daily(B, other))))?.code).toBe(
      "42501",
    );
    expect(
      (
        await asA((tx) =>
          tx.insert(socialAccountDaily).values(daily(A, { ...other, connectionId: yt[B] ?? "" })),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(socialAccounts)
            .values({ workspaceId: A, connectionId: yt[B] ?? "", accountId: "UCzzz" }),
        )
      )?.code,
    ).toBe("23503");
    for (const table of tables) {
      const gone = await conn.tenant.withWorkspace(A, (tx) =>
        tx
          .delete(table)
          .where(eq(table.connectionId, yt[B] ?? ""))
          .returning(),
      );
      expect(gone).toEqual([]);
    }
    expect(
      await conn.tenant.withWorkspace(B, (tx) => tx.select().from(socialPostDaily)),
    ).toHaveLength(2);
  });

  it("keeps what a platform doesn't report as null, not 0", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(socialAccountDaily));
    expect(row).toMatchObject({
      impressions: null,
      clicks: null,
      followersGainedPaid: null,
      followersNetChange: null,
      videoViews: 1200,
      watchMinutes: "3456.5",
    });
  });

  it("lets the folded (other) row and a net change go below zero, and nothing else", async () => {
    expect(
      await asA((tx) =>
        tx.insert(socialPostDaily).values(
          post(A, {
            date: "2026-03-04",
            postId: "(other)",
            folded: true,
            videoViews: -12,
            watchMinutes: "-3.5",
          }),
        ),
      ),
    ).toBeUndefined();
    expect(
      await asA((tx) =>
        tx
          .insert(socialAccountDaily)
          .values(daily(A, { date: "2026-03-05", followersNetChange: -4, followersGained: null })),
      ),
    ).toBeUndefined();
    const bad: [string, () => ReturnType<typeof asA>][] = [
      [
        "negative views",
        () =>
          asA((tx) =>
            tx.insert(socialAccountDaily).values(daily(A, { date: "2026-03-06", videoViews: -1 })),
          ),
      ],
      [
        "negative watch time",
        () =>
          asA((tx) =>
            tx
              .insert(socialAccountDaily)
              .values(daily(A, { date: "2026-03-06", watchMinutes: "-1" })),
          ),
      ],
      [
        "negative losses",
        () =>
          asA((tx) =>
            tx
              .insert(socialAccountDaily)
              .values(daily(A, { date: "2026-03-06", followersLost: -1 })),
          ),
      ],
      [
        "a zone that isn't one",
        () =>
          asA((tx) =>
            tx
              .insert(socialAccountDaily)
              .values(daily(A, { date: "2026-03-06", sourceTz: "Mars/Olympus" })),
          ),
      ],
      [
        "(other) not folded",
        () =>
          asA((tx) =>
            tx.insert(socialPostDaily).values(post(A, { date: "2026-03-06", postId: "(other)" })),
          ),
      ],
      [
        "a folded video",
        () =>
          asA((tx) =>
            tx.insert(socialPostDaily).values(post(A, { date: "2026-03-06", folded: true })),
          ),
      ],
      [
        "negative followers",
        () =>
          asA((tx) =>
            tx
              .insert(socialAccountSnapshot)
              .values(snapshot(A, { date: "2026-03-06", followers: -1 })),
          ),
      ],
      [
        "a format with capitals",
        () =>
          asA((tx) =>
            tx.insert(socialPosts).values({
              workspaceId: A,
              connectionId: yt[A] ?? "",
              postId: "v2",
              accountId: CHANNEL,
              format: "Short",
            }),
          ),
      ],
      [
        "(other) as a post",
        () =>
          asA((tx) =>
            tx.insert(socialPosts).values({
              workspaceId: A,
              connectionId: yt[A] ?? "",
              postId: "(other)",
              accountId: CHANNEL,
            }),
          ),
      ],
    ];
    for (const [what, write] of bad) {
      expect((await write())?.code, what).toBe("23514");
    }
  });

  it("checks a traffic row's source, content type and counts", async () => {
    const day = { date: "2026-03-05" };
    expect(
      await asA((tx) => tx.insert(socialTrafficDaily).values(traffic(A, day))),
    ).toBeUndefined();
    for (const bad of [
      { trafficSource: "YT_SEARCH" },
      { trafficSource: "" },
      { contentType: "Shorts" },
      { videoViews: -1 },
      { watchMinutes: "-0.5" },
    ]) {
      expect(
        (await asA((tx) => tx.insert(socialTrafficDaily).values(traffic(A, { ...day, ...bad }))))
          ?.code,
        JSON.stringify(bad),
      ).toBe("23514");
    }
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const name of [
      "social_account_daily",
      "social_post_daily",
      "social_account_snapshot",
      "social_traffic_daily",
    ]) {
      expect(
        (await asA((tx) => tx.execute(sql.raw(`update wh.${name} set run_id = run_id`))))?.code,
        name,
      ).toBe("42501");
    }
    // Names can be updated, so a rename shows on all history.
    expect(
      await asA((tx) =>
        tx
          .update(socialPosts)
          .set({ title: "Renamed" })
          .where(eq(socialPosts.postId, "vid00000001")),
      ),
    ).toBeUndefined();
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, yt[B] ?? "")),
    );
    for (const table of tables) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
  });
});
