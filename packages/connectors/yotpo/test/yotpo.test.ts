// The Yotpo connector (ADR 0047) against doc-shaped fixtures: which reviews count (published,
// native), product and site reviews apart, the day each counts on in the brand's zone, the zeros,
// the product re-cut and its product names, the access token, one listing for every window and both streams, the quick
// window, and what never leaves memory.
import { runSync, type StreamState } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connector, PACING, resetListingCache, shopifyProductId } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { replayYotpo, type Seen, type YotpoFixtures } from "./replay.ts";

const data = fixtures as unknown as YotpoFixtures;
const TODAY = "2026-12-14";
const now = () => "2026-12-14T18:00:00.000Z";
const noSleep = async () => {};
const REVIEWS = `/v1/apps/${data.credentials.storeId}/reviews`;
const TOKEN = `/core/v3/stores/${data.credentials.storeId}/access_tokens`;
const PRODUCTS = `/core/v3/stores/${data.credentials.storeId}/products`;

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
    config: { storeId: over.storeId ?? data.credentials.storeId },
    credentials: data.credentials,
    http: http ?? replayYotpo(data, seen),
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

const on = (rows: Record<string, unknown>[], date: string, subject = "product") =>
  rows.filter((r) => r.date === date && (r.subject === undefined || r.subject === subject));
const byRating = (rows: Record<string, unknown>[], date: string, subject = "product") =>
  Object.fromEntries(on(rows, date, subject).map((r) => [r.rating, r.reviews]));
const ZERO = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

describe("yotpo reviews_daily", () => {
  it("counts published reviews on their creation day in the brand's zone, both subjects, with 0s", async () => {
    const { result, rows } = await sync("reviews_daily");
    expect(result.error).toBeUndefined();
    expect(on(rows, "2026-12-03")).toContainEqual({
      date: "2026-12-03",
      subject: "product",
      rating: 5,
      reviews: 2,
      ratingSum: 10,
      verifiedReviews: 1,
    });
    // Ten rows a day: two subjects, five ratings.
    expect(rows.filter((r) => r.date === "2026-12-03")).toHaveLength(10);
    // The `yotpo_site_reviews` sku is a store review; only verified_buyer counts as verified.
    expect(byRating(rows, "2026-12-08", "store")).toEqual({ ...ZERO, 2: 1, 4: 1 });
    expect(on(rows, "2026-12-08", "store").find((r) => r.rating === 4)?.verifiedReviews).toBe(1);
    expect(byRating(rows, "2026-12-08", "product")).toEqual(ZERO);
    expect(on(rows, "2026-11-30").find((r) => r.rating === 1)?.verifiedReviews).toBe(0);
    // 05:30 UTC on June 15 is 23:30 in Denver on June 14.
    expect(byRating(rows, "2026-06-14")).toEqual({ ...ZERO, 5: 1 });
    expect(byRating(rows, TODAY, "store")).toEqual(ZERO);
  });

  it("leaves out unpublished, archived, escalated and syndicated reviews", async () => {
    const { rows } = await sync("reviews_daily");
    expect(byRating(rows, "2026-12-09")).toEqual(ZERO);
    expect(byRating(rows, "2026-12-10")).toEqual(ZERO);
    expect(byRating(rows, "2026-12-13")).toEqual(ZERO);
    expect(byRating(rows, "2026-12-12")).toEqual({ ...ZERO, 4: 1 });
    // A product sku that isn't a Shopify id still counts in the totals.
    expect(byRating(rows, "2026-12-11")).toEqual({ ...ZERO, 3: 1 });
    // The whole history: reviews 1 to 9, 13 and 14.
    expect(rows.reduce((n, r) => n + Number(r.reviews), 0)).toBe(11);
  });

  it("still drops an unpublished or syndicated review if Yotpo lists one anyway", async () => {
    const http = replayYotpo({
      ...data,
      reviews: data.reviews.map((r) => ({ ...r, deleted: false, source: "native" })),
    });
    const all = await sync("reviews_daily", ctx([], http));
    // Read as published and native, every review counts but the archived one.
    expect(all.rows.reduce((n, r) => n + Number(r.reviews), 0)).toBe(14);
    resetListingCache();
    const listed = async (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname !== REVIEWS) return replayYotpo(data)(req);
      const page = Number(url.searchParams.get("page"));
      return Response.json({ reviews: page === 1 ? data.reviews : [] });
    };
    const kept = await sync("reviews_daily", ctx([], listed));
    expect(kept.rows.reduce((n, r) => n + Number(r.reviews), 0)).toBe(11);
  });

  it("writes rows from the earliest published review in its first pass, leaving nothing to backfill", async () => {
    const first = await sync("reviews_daily");
    const days = [...new Set(first.rows.map((r) => String(r.date)))].sort();
    expect(days[0]).toBe("2025-09-01");
    expect(byRating(first.rows, "2025-09-01")).toEqual({ ...ZERO, 5: 1 });
    expect(first.result.state.cursor).toBe("2025-09-01");
    const back = await sync("reviews_daily", ctx(), {
      mode: "backfill",
      state: first.result.state,
      dest: first.dest,
    });
    expect(back.result.error).toBeUndefined();
    expect(back.result.windows).toEqual([]);
  });

  it("never lets a reviewer, email, order, text, review id, secret or token out of memory", async () => {
    const c = ctx();
    const days = await sync("reviews_daily", c);
    const products = await sync("review_products_daily", c);
    const accounts = await connector.listAccounts?.(c);
    const text = JSON.stringify([days.rows, products.rows, accounts, c.logs]);
    for (const leak of [
      "reviewer@example.com",
      "Demo Reviewer",
      "DEMO-ORDER-1001",
      "Made-up review text",
      "Made-up title",
      "500001",
      "Made-up product description",
      "demo-trail-mug",
      "DEMO-MUG-1",
      data.credentials.secret,
      data.accessToken,
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("trades the secret for a token once and lists once for every window and both streams of a run", async () => {
    const seen: Seen[] = [];
    const c = ctx(seen);
    const first = await sync("reviews_daily", c);
    await sync("review_products_daily", c);
    await sync("reviews_daily", c, { mode: "backfill", state: first.result.state });
    expect(seen.filter((s) => s.path === TOKEN)).toEqual([
      { method: "POST", path: TOKEN, params: {} },
    ]);
    const reads = seen.filter((s) => s.path === REVIEWS);
    expect(reads).toHaveLength(1);
    expect(reads[0]?.params).toEqual({ source: "native", page: "1", count: "100" });
  });

  it("reads every page until a short one", async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      ...data.reviews[0],
      id: 700000 + i,
      created_at: new Date(Date.parse("2026-01-01T17:00:00Z") + i * 3_600_000).toISOString(),
    }));
    const seen: Seen[] = [];
    const { result, rows } = await sync(
      "reviews_daily",
      ctx([], replayYotpo({ ...data, reviews: many }, seen)),
    );
    expect(result.error).toBeUndefined();
    expect(seen.filter((s) => s.path === REVIEWS).map((s) => s.params.page)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(rows.reduce((n, r) => n + Number(r.reviews), 0)).toBe(250);
  });

  it("reads the quick window by creation day, keeping the earliest day from the full pass", async () => {
    const first = await sync("reviews_daily");
    resetListingCache();
    const seen: Seen[] = [];
    const quick = await sync("reviews_daily", ctx(seen), {
      state: { ...first.result.state, lastFullAt: "2026-12-14T12:00:00.000Z" },
      dest: first.dest,
    });
    expect(quick.result.windows.map((w) => w.window)).toEqual([{ from: "2026-12-01", to: TODAY }]);
    expect(seen.find((s) => s.path === REVIEWS)?.params.since_date).toBe("2026-11-30");
    expect(quick.result.state.cursor).toBe(first.result.state.cursor);
    expect(on(quick.rows, "2026-12-01")).toHaveLength(5);
    expect(byRating(quick.rows, "2026-12-03")).toEqual({ ...ZERO, 5: 2 });
  });
});

describe("yotpo review_products_daily", () => {
  it("cuts product reviews by Shopify product, only days with one, no store reviews or other skus", async () => {
    const { result, rows } = await sync("review_products_daily");
    expect(result.error).toBeUndefined();
    expect(rows.find((r) => r.date === "2026-03-02")).toEqual({
      date: "2026-03-02",
      productId: "7000000002",
      rating: 3,
      reviews: 1,
      ratingSum: 3,
      verifiedReviews: 1,
      productTitle: "Demo Camp Blanket",
      productHandle: null,
    });
    expect(rows.map((r) => r.date)).toEqual([
      "2025-09-01",
      "2025-11-20",
      "2026-03-02",
      "2026-06-14",
      "2026-11-30",
      "2026-12-03",
      "2026-12-12",
    ]);
  });

  it("names each product from Yotpo's products list, asking once per listing by external id", async () => {
    const seen: Seen[] = [];
    const c = ctx(seen);
    const first = await sync("review_products_daily", c);
    await sync("review_products_daily", c, { mode: "backfill", state: first.result.state });
    expect(Object.fromEntries(first.rows.map((r) => [r.productId, r.productTitle]))).toEqual({
      "7000000001": "Demo Trail Mug",
      "7000000002": "Demo Camp Blanket",
    });
    expect(seen.filter((s) => s.path === PRODUCTS)).toEqual([
      { method: "GET", path: PRODUCTS, params: { external_ids: "7000000001,7000000002" } },
    ]);
    expect(seen.filter((s) => s.path === TOKEN)).toHaveLength(1);
  });

  it("asks for at most 100 products a call, and leaves a product Yotpo doesn't have unnamed", async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      ...data.reviews[0],
      id: 600000 + i,
      sku: String(7100000000 + i),
    }));
    const seen: Seen[] = [];
    const { result, rows } = await sync(
      "review_products_daily",
      ctx([], replayYotpo({ ...data, reviews: many }, seen)),
    );
    expect(result.error).toBeUndefined();
    const calls = seen.filter((s) => s.path === PRODUCTS);
    expect(calls.map((s) => s.params.external_ids?.split(",").length)).toEqual([100, 100, 50]);
    expect(rows).toHaveLength(250);
    expect(rows.every((r) => r.productTitle === null)).toBe(true);
  });

  it("keeps the counts with no names when the store can't read products", async () => {
    const replay = replayYotpo(data);
    const http = async (req: Request) =>
      new URL(req.url).pathname === PRODUCTS
        ? Response.json({ errors: [{ message: "Forbidden" }] }, { status: 403 })
        : replay(req);
    const c = ctx([], http);
    const { result, rows } = await sync("review_products_daily", c);
    expect(result.error).toBeUndefined();
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.productTitle === null)).toBe(true);
    expect(JSON.stringify(c.logs)).toContain("yotpo product names unavailable");
  });

  it("fails the run, to be tried again, when Yotpo's products list is down", async () => {
    const replay = replayYotpo(data);
    const http = async (req: Request) =>
      new URL(req.url).pathname === PRODUCTS ? new Response("", { status: 503 }) : replay(req);
    const { result } = await sync("review_products_daily", ctx([], http));
    expect(String(result.error)).toContain("Yotpo 503");
  });

  it("reads a sku as a Shopify product id only when it's digits", () => {
    expect(shopifyProductId("7000000001")).toBe("7000000001");
    expect(shopifyProductId(7000000001)).toBe("7000000001");
    for (const other of ["DEMO-SKU-1", "", null, undefined, "1".repeat(31)]) {
      expect(shopifyProductId(other)).toBeNull();
    }
  });
});

describe("yotpo access", () => {
  it("lists the one store the credentials reach, by its store ID", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      {
        id: data.credentials.storeId,
        name: "Yotpo store DemoYotp",
        timeZone: null,
        currency: null,
      },
    ]);
  });

  it("refuses credentials for another store", async () => {
    expect(await connector.check(ctx([], undefined, { storeId: "another" }))).toEqual({
      ok: false,
      reason: "these Yotpo credentials are for another store than the connection's",
    });
  });

  it("says a refused secret needs pasting again, and missing API access, plainly", async () => {
    const status = (code: number) => async () =>
      Response.json({ message: "nope" }, { status: code });
    expect(await connector.check(ctx([], status(401)))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("paste them again"),
    });
    expect(await connector.check(ctx([], status(403)))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("may not include API access"),
    });
  });

  it("asks for a fresh token once when a held one is refused", async () => {
    const seen: Seen[] = [];
    let refused = 0;
    const replay = replayYotpo(data, seen);
    const http = async (req: Request) => {
      if (new URL(req.url).pathname === REVIEWS && refused === 0) {
        refused += 1;
        return Response.json({ message: "Access denied" }, { status: 401 });
      }
      return replay(req);
    };
    // The page after the first reuses the held token; a 401 there renews it.
    const many = Array.from({ length: 150 }, (_, i) => ({ ...data.reviews[0], id: 800000 + i }));
    const replayMany = replayYotpo({ ...data, reviews: many }, seen);
    let pages = 0;
    const stale = async (req: Request) => {
      if (new URL(req.url).pathname === REVIEWS && ++pages === 2) {
        return Response.json({ message: "Access denied" }, { status: 401 });
      }
      return replayMany(req);
    };
    const { result } = await sync("reviews_daily", ctx([], stale));
    expect(result.error).toBeUndefined();
    expect(seen.filter((s) => s.path === TOKEN)).toHaveLength(2);
    // A 401 on a token just fetched needs new credentials, without a second try.
    expect(await connector.check(ctx([], http))).toMatchObject({ ok: false });
    expect(refused).toBe(1);
  });

  it("waits out a 429 and sends the call again", async () => {
    let calls = 0;
    const replay = replayYotpo(data);
    const http = async (req: Request) => {
      calls += 1;
      if (calls === 1) return new Response("{}", { status: 429, headers: { "retry-after": "1" } });
      return replay(req);
    };
    expect(await connector.check(ctx([], http))).toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it("fails rather than guess the day of a time without its zone", async () => {
    const bad: YotpoFixtures = {
      ...data,
      reviews: [{ ...data.reviews[0], created_at: "2026-12-01T10:00:00" }],
    };
    const { result } = await sync("reviews_daily", ctx([], replayYotpo(bad)));
    expect(String(result.error)).toContain("without a time zone");
  });

  it("fails rather than loop when every page is the same", async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ ...data.reviews[0], id: 1 + i }));
    const replay = replayYotpo(data);
    const http = async (req: Request) =>
      new URL(req.url).pathname === REVIEWS ? Response.json({ reviews: page }) : replay(req);
    const { result } = await sync("reviews_daily", ctx([], http));
    expect(String(result.error)).toContain("repeated a page");
  });
});
