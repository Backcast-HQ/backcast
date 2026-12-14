// Organic social's folded rows (ADR 0022): a totals load recomputes each covered day's `(other)`
// as the day's account total less its listed posts, so the breakdown adds up to the restated total.
// Days the post stream never read get none, nulls stay null, and another connection's rows and
// another workspace's stay as they were.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialPostDaily,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { socialAccountDaily } from "@backcast/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineWhMapping, loadWh, rawDestination, refoldSocialPosts } from "../src/index.ts";

const CHANNEL = "UCaaaaaaaaaaaaaaaaaaaaaa";
const SECOND = "UCbbbbbbbbbbbbbbbbbbbbbb";
const payload = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  views: z.int(),
  minutes: z.string(),
  likes: z.int().nullable(),
});
const totals = defineWhMapping({
  provider: "fake-social",
  stream: "account_daily",
  table: socialAccountDaily,
  payload,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      videoViews: row.views,
      watchMinutes: row.minutes,
      likes: row.likes,
      runId: ctx.runId,
    },
  ],
  afterLoad: refoldSocialPosts,
});

describe.runIf(adminUrl)("refolding (other) from restated totals", () => {
  const A = randomUUID();
  const B = randomUUID();
  const conn = { [A]: randomUUID(), [B]: randomUUID() };
  const second = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const post = (
    ws: string,
    connectionId: string,
    date: string,
    postId: string,
    views: number,
    minutes: string,
  ) => ({
    workspaceId: ws,
    connectionId,
    date,
    accountId: CHANNEL,
    postId,
    folded: postId === "(other)",
    sourceTz: "America/Los_Angeles",
    videoViews: views,
    watchMinutes: minutes,
    likes: postId === "(other)" ? 0 : 1,
    runId: randomUUID(),
  });
  const load = async (ws: string, connectionId: string, rows: object[]) => {
    const window = { from: "2026-03-01", to: "2026-03-05" };
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: "account_daily", key: ["accountId"] }],
    }).replaceWindow(
      connectionId,
      "account_daily",
      window,
      rows.map((r) => ({ accountId: CHANNEL, ...r })) as never,
    );
    return loadWh({
      db: c,
      workspaceId: ws,
      connectionId,
      stream: "account_daily",
      window,
      runId: randomUUID(),
      sourceTz: "America/Los_Angeles",
      mapping: totals,
      keepFrom: null,
    });
  };
  const folded = (ws: string, connectionId: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          account: socialPostDaily.accountId,
          date: socialPostDaily.date,
          views: socialPostDaily.videoViews,
          minutes: socialPostDaily.watchMinutes,
          likes: socialPostDaily.likes,
          comments: socialPostDaily.comments,
        })
        .from(socialPostDaily)
        .where(
          and(eq(socialPostDaily.connectionId, connectionId), eq(socialPostDaily.folded, true)),
        )
        .orderBy(asc(socialPostDaily.accountId), asc(socialPostDaily.date)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_social_refold");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        const ids = ws === A ? [conn[A] ?? "", second] : [conn[B] ?? ""];
        for (const [i, id] of ids.entries()) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider: "fake-social",
            externalAccountId: `${slug}-${i}`,
            name: slug,
          });
        }
        for (const t of ["wh.social_account_daily", "wh.social_post_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        for (const id of ids) {
          await tx.insert(socialPostDaily).values([
            // Day 1: two videos and a stale (other).
            post(ws, id, "2026-03-01", "v1", 50, "100"),
            post(ws, id, "2026-03-01", "v2", 30, "40.5"),
            post(ws, id, "2026-03-01", "(other)", 999, "999"),
            // Day 2: one video, no (other) yet.
            post(ws, id, "2026-03-02", "v1", 10, "20"),
            // Day 3: only an (other): the report listed nothing that day.
            post(ws, id, "2026-03-03", "(other)", 7, "7"),
            // Day 5: read by the post stream, but the totals haven't reported it yet.
            post(ws, id, "2026-03-05", "(other)", 55, "55"),
            // A second channel on the same connection, on day 1.
            { ...post(ws, id, "2026-03-01", "v9", 4, "4"), accountId: SECOND },
          ]);
        }
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("recomputes (other) for each day the post stream read, and only those", async () => {
    await load(A, conn[A] ?? "", [
      { date: "2026-03-01", views: 100, minutes: "150", likes: 4 },
      { date: "2026-03-02", views: 8, minutes: "20", likes: null },
      { date: "2026-03-03", views: 12, minutes: "12.25", likes: 0 },
      // Day 4: no post rows, so no (other).
      { date: "2026-03-04", views: 5, minutes: "5", likes: 0 },
      { date: "2026-03-01", views: 10, minutes: "5", likes: 3, accountId: SECOND },
    ]);
    const at = (
      account: string,
      date: string,
      views: number,
      minutes: string,
      likes: number | null,
    ) => ({
      account,
      date,
      views,
      minutes,
      likes,
      comments: null,
    });
    expect(await folded(A, conn[A] ?? "")).toEqual([
      at(CHANNEL, "2026-03-01", 20, "9.5", 2),
      // Invalid views removed after the fact: the rest may go below zero. No likes reported.
      at(CHANNEL, "2026-03-02", -2, "0", null),
      at(CHANNEL, "2026-03-03", 12, "12.25", 0),
      // No totals for the day yet: the (other) it had stays.
      at(CHANNEL, "2026-03-05", 55, "55", 0),
      // Each channel's rest comes from its own totals and videos.
      at(SECOND, "2026-03-01", 6, "1", 2),
    ]);
  });

  it("leaves the listed rows, other connections and other workspaces alone", async () => {
    const listed = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(socialPostDaily)
        .where(
          and(eq(socialPostDaily.connectionId, conn[A] ?? ""), eq(socialPostDaily.folded, false)),
        ),
    );
    expect(listed).toEqual([{ n: 4 }]);
    for (const [ws, id] of [
      [A, second],
      [B, conn[B] ?? ""],
    ] as const) {
      expect((await folded(ws, id)).map((r) => r.views)).toEqual([999, 7, 55]);
    }
  });

  it("is the same when run twice", async () => {
    const rows = [
      { date: "2026-03-01", views: 100, minutes: "150", likes: 4 },
      { date: "2026-03-02", views: 8, minutes: "20", likes: null },
      { date: "2026-03-03", views: 12, minutes: "12.25", likes: 0 },
      { date: "2026-03-04", views: 5, minutes: "5", likes: 0 },
      { date: "2026-03-01", views: 10, minutes: "5", likes: 3, accountId: SECOND },
    ];
    const before = await folded(A, conn[A] ?? "");
    await load(A, conn[A] ?? "", rows);
    expect(await folded(A, conn[A] ?? "")).toEqual(before);
  });
});
