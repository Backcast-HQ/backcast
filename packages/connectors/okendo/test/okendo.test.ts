// The Okendo connector (ADR 0047) against hand-built fixtures: which reviews count, the day each
// counts on in the brand's zone, the zeros, the product re-cut and its titles, one listing for
// every window and both streams, the quick window, and what never leaves memory.
import { initialStreamState, runSync, type StreamState } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connector, PACING, resetListingCache } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { API, type OkendoFixtures, replayOkendo, type Seen } from "./replay.ts";

const data = fixtures as unknown as OkendoFixtures;
const TODAY = "2026-12-14";
const now = () => "2026-12-14T18:00:00.000Z";
const noSleep = async () => {};

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});
beforeEach(() => resetListingCache());

function ctx(
  seen: Seen[] = [],
  http?: (req: Request) => Promise<Response>,
  over: { storeId?: string } = {},
) {
  return testContext({
    config: { storeId: over.storeId ?? data.credentials.userId },
    credentials: data.credentials,
    http: http ?? replayOkendo(data, seen, 4),
    accountTimeZone: "America/Denver",
  });
}

async function sync(
  stream: string,
  c = ctx(),
  opts: {
    state?: StreamState | null;
    mode?: "incremental" | "backfill";
    dest?: MemoryDestination;
  } = {},
) {
  const dest = opts.dest ?? new MemoryDestination();
  const result = await runSync(connector, stream, c, dest, {
    today: TODAY,
    mode: opts.mode ?? "incremental",
    state: opts.state ?? null,
    now,
    sleep: noSleep,
  });
  return {
    result,
    dest,
    rows: dest.rows(c.connectionId, stream) as unknown as Record<string, unknown>[],
  };
}

const on = (rows: Record<string, unknown>[], date: string) => rows.filter((r) => r.date === date);
const byRating = (rows: Record<string, unknown>[], date: string) =>
  Object.fromEntries(on(rows, date).map((r) => [r.rating, r.reviews]));

describe("okendo reviews_daily", () => {
  it("counts approved reviews on their creation day in the brand's zone, with every rating's 0", async () => {
    const { result, rows } = await sync("reviews_daily");
    expect(result.error).toBeUndefined();
    // Two five-star reviews on Dec 3, one of them verified.
    expect(on(rows, "2026-12-03")).toEqual([
      {
        date: "2026-12-03",
        subject: "product",
        rating: 1,
        reviews: 0,
        ratingSum: 0,
        verifiedReviews: 0,
      },
      {
        date: "2026-12-03",
        subject: "product",
        rating: 2,
        reviews: 0,
        ratingSum: 0,
        verifiedReviews: 0,
      },
      {
        date: "2026-12-03",
        subject: "product",
        rating: 3,
        reviews: 0,
        ratingSum: 0,
        verifiedReviews: 0,
      },
      {
        date: "2026-12-03",
        subject: "product",
        rating: 4,
        reviews: 0,
        ratingSum: 0,
        verifiedReviews: 0,
      },
      {
        date: "2026-12-03",
        subject: "product",
        rating: 5,
        reviews: 2,
        ratingSum: 10,
        verifiedReviews: 1,
      },
    ]);
    // 05:30 UTC on June 15 is the evening of June 14 in Denver.
    expect(byRating(rows, "2026-06-14")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 });
    expect(byRating(rows, "2026-06-15")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    // A quiet day is 0, not no data, through the window's end.
    expect(byRating(rows, TODAY)).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  });

  it("leaves out pending, rejected, syndicated and test reviews, and counts imported ones", async () => {
    const { rows } = await sync("reviews_daily");
    expect(byRating(rows, "2026-12-09")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    expect(byRating(rows, "2026-12-10")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    expect(byRating(rows, "2026-12-12")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 });
    // A product Okendo doesn't name as Shopify's still counts in the totals.
    expect(byRating(rows, "2026-12-08")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 });
    const total = rows.reduce((n, r) => n + Number(r.reviews), 0);
    // The whole history: reviews 1 to 8 and 13.
    expect(total).toBe(9);
  });

  it("writes rows from the earliest published review in its first pass, leaving nothing to backfill", async () => {
    const first = await sync("reviews_daily");
    const days = [...new Set(first.rows.map((r) => String(r.date)))].sort();
    expect(days[0]).toBe("2025-09-01");
    expect(byRating(first.rows, "2025-09-01")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 });
    // The cursor keeps the earliest day, for the quick window.
    expect(first.result.state.cursor).toBe("2025-09-01");
    // Every pass reads the whole history (ADR 0047), so a backfill reads no window.
    const back = await sync("reviews_daily", ctx(), {
      mode: "backfill",
      state: first.result.state,
      dest: first.dest,
    });
    expect(back.result.error).toBeUndefined();
    expect(back.result.windows).toEqual([]);
  });

  it("never lets a reviewer, text, order or review id out of memory", async () => {
    const c = ctx();
    const { rows } = await sync("reviews_daily", c);
    const products = await sync("review_products_daily", c);
    const text = JSON.stringify([rows, products.rows, c.logs]);
    for (const leak of [
      "reviewer@example.com",
      "Demo Reviewer",
      "Made-up review text",
      "Made-up title",
      "00000000-0000-4000-8000-000000000001",
      "9000000001",
      "positive",
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("lists once for every window and both streams of a run, filtered to published reviews", async () => {
    const seen: Seen[] = [];
    const c = ctx(seen);
    const first = await sync("reviews_daily", c);
    await sync("review_products_daily", c);
    await sync("reviews_daily", c, { mode: "backfill", state: first.result.state });
    const firstPages = seen.filter((s) => s.params.offset === undefined);
    expect(firstPages).toHaveLength(1);
    expect(firstPages[0]).toMatchObject({
      path: "/enterprise/reviews",
      params: { status: "approved", isSyndicated: "false", limit: "100" },
      version: "2025-02-01",
    });
    expect(firstPages[0]?.params.dateFrom).toBeUndefined();
  });

  it("reads the quick window by creation time, keeping the earliest day from the full pass", async () => {
    const first = await sync("reviews_daily");
    resetListingCache();
    const seen: Seen[] = [];
    const quick = await sync("reviews_daily", ctx(seen), {
      state: { ...first.result.state, lastFullAt: "2026-12-14T12:00:00.000Z" },
      dest: first.dest,
    });
    expect(quick.result.windows.map((w) => w.window)).toEqual([{ from: "2026-12-01", to: TODAY }]);
    expect(seen[0]?.params.dateFrom).toBe("2026-11-30T00:00:00.000Z");
    expect(quick.result.state.cursor).toBe(first.result.state.cursor);
    // Every day of the quick window keeps its five rows.
    expect(on(quick.rows, "2026-12-01")).toHaveLength(5);
    expect(byRating(quick.rows, "2026-12-03")).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 2 });
  });
});

describe("okendo review_products_daily", () => {
  it("cuts product reviews by Shopify product, only days with one, with the latest title", async () => {
    const { result, rows } = await sync("review_products_daily");
    expect(result.error).toBeUndefined();
    expect(rows).toEqual([
      expect.objectContaining({ date: "2025-09-01", productId: "7000000001", rating: 5 }),
      expect.objectContaining({ date: "2025-11-20", productId: "7000000001", rating: 4 }),
      {
        date: "2026-03-02",
        productId: "7000000002",
        rating: 3,
        reviews: 1,
        ratingSum: 3,
        verifiedReviews: 1,
        productTitle: "Demo Linen Shirt (new)",
        productHandle: null,
      },
      expect.objectContaining({ date: "2026-06-14", productId: "7000000001", rating: 5 }),
      expect.objectContaining({ date: "2026-11-30", productId: "7000000002", rating: 1 }),
      expect.objectContaining({ date: "2026-12-03", productId: "7000000001", reviews: 2 }),
      expect.objectContaining({ date: "2026-12-12", productId: "7000000001", rating: 4 }),
    ]);
  });
});

describe("okendo access", () => {
  it("lists the one store the credentials reach, in the brand's zone", async () => {
    const accounts = await connector.listAccounts?.(ctx());
    expect(accounts).toEqual([
      {
        id: data.credentials.userId,
        name: "Okendo store 00000000",
        timeZone: null,
        currency: null,
      },
    ]);
  });

  it("refuses credentials for another store", async () => {
    expect(await connector.check(ctx([], undefined, { storeId: "another" }))).toEqual({
      ok: false,
      reason: "these Okendo credentials are for another store than the connection's",
    });
  });

  it("says a refused key needs pasting again, and missing Merchant API access, plainly", async () => {
    const status = (code: number) => async () =>
      Response.json({ message: "nope" }, { status: code });
    const refused = await connector.check(ctx([], status(401)));
    expect(refused).toMatchObject({
      ok: false,
      reason: expect.stringContaining("paste them again"),
    });
    const noAccess = await connector.check(ctx([], status(403)));
    expect(noAccess).toMatchObject({
      ok: false,
      reason: expect.stringContaining("ask Okendo support to turn it on"),
    });
  });

  it("waits out a 429 and sends the call again", async () => {
    let calls = 0;
    const replay = replayOkendo(data);
    const http = async (req: Request) => {
      calls += 1;
      if (calls === 1) return new Response("{}", { status: 429, headers: { "retry-after": "1" } });
      return replay(req);
    };
    expect(await connector.check(ctx([], http))).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("fails rather than guess the day of a time without its zone", async () => {
    const bad: OkendoFixtures = {
      ...data,
      reviews: [{ ...data.reviews[0], dateCreated: "2026-12-01T10:00:00" }],
    };
    const { result } = await sync("reviews_daily", ctx([], replayOkendo(bad)));
    expect(String(result.error)).toContain("without a time zone");
    expect(result.state.status).toBe("failing");
  });

  it("only follows a next page on Okendo's own API", async () => {
    const http = async (req: Request) => {
      const url = new URL(req.url);
      if (url.origin !== API) return new Response("{}", { status: 500 });
      return Response.json({ reviews: [], nextUrl: "//evil.example/reviews" });
    };
    const { result } = await sync("reviews_daily", ctx([], http), {
      state: initialStreamState(),
    });
    expect(String(result.error)).toContain("can't follow");
  });
});
