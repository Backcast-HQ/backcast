// The Judge.me connector (ADR 0047) against hand-built fixtures: which reviews count (curated ok,
// never hidden), product and store reviews apart, the day each counts on in the brand's zone, the
// zeros, the product re-cut with its latest title and handle, one listing for every window and
// both streams, and what never leaves memory.
import { runSync, type StreamState } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connector,
  isShopDomain,
  normalizeShopDomain,
  PACING,
  resetListingCache,
} from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type JudgeMeFixtures, replayJudgeMe, type Seen } from "./replay.ts";

const data = fixtures as unknown as JudgeMeFixtures;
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
  over: { shopDomain?: string } = {},
) {
  return testContext({
    config: { shopDomain: over.shopDomain ?? data.credentials.shopDomain },
    credentials: data.credentials,
    http: http ?? replayJudgeMe(data, seen, 4),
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

describe("judge-me reviews_daily", () => {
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
    // A review without a product is a store review.
    expect(byRating(rows, "2026-12-08", "store")).toEqual({ ...ZERO, 2: 1, 4: 1 });
    expect(byRating(rows, "2026-12-08", "product")).toEqual(ZERO);
    // 23:30 in Denver on June 14 stays on June 14.
    expect(byRating(rows, "2026-06-14")).toEqual({ ...ZERO, 5: 1 });
    expect(byRating(rows, TODAY, "store")).toEqual(ZERO);
  });

  it("leaves out reviews awaiting curation, spam and hidden ones, and counts imported ones", async () => {
    const { rows } = await sync("reviews_daily");
    expect(byRating(rows, "2026-12-09")).toEqual(ZERO);
    expect(byRating(rows, "2026-12-10")).toEqual(ZERO);
    expect(byRating(rows, "2026-12-12")).toEqual({ ...ZERO, 4: 1 });
    // The whole history: reviews 1 to 9 and 13.
    expect(rows.reduce((n, r) => n + Number(r.reviews), 0)).toBe(10);
  });

  it("writes rows from the earliest published review in its first pass, leaving nothing to backfill", async () => {
    const first = await sync("reviews_daily");
    const days = [...new Set(first.rows.map((r) => String(r.date)))].sort();
    expect(days[0]).toBe("2025-09-01");
    expect(byRating(first.rows, "2025-09-01")).toEqual({ ...ZERO, 5: 1 });
    // Every pass reads the whole history (ADR 0047), so a backfill reads no window.
    const back = await sync("reviews_daily", ctx(), {
      mode: "backfill",
      state: first.result.state,
      dest: first.dest,
    });
    expect(back.result.error).toBeUndefined();
    expect(back.result.windows).toEqual([]);
  });

  it("never lets a reviewer, email, IP address, text or review id out of memory", async () => {
    const c = ctx();
    const days = await sync("reviews_daily", c);
    const products = await sync("review_products_daily", c);
    const accounts = await connector.listAccounts?.(c);
    const text = JSON.stringify([days.rows, products.rows, accounts, c.logs]);
    for (const leak of [
      "reviewer@example.com",
      "Demo Reviewer",
      "192.0.2.10",
      "Made-up review text",
      "Made-up title",
      "300001",
      "owner@example.com",
      "Demo Owner",
      "+15550101",
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("lists every page once for every window and both streams of a run", async () => {
    const seen: Seen[] = [];
    const c = ctx(seen);
    const first = await sync("reviews_daily", c);
    await sync("review_products_daily", c);
    await sync("reviews_daily", c, { mode: "backfill", state: first.result.state });
    const reads = seen.filter((s) => s.path === "/api/v1/reviews");
    // 13 reviews, 4 a page: four pages, the last short.
    expect(reads.map((s) => s.params.page)).toEqual(["1", "2", "3", "4"]);
    expect(reads[0]?.params).toMatchObject({
      per_page: "100",
      shop_domain: "demo-store.myshopify.com",
    });
  });

  it("refreshes once a day: an incremental run within the day reads nothing", async () => {
    const first = await sync("reviews_daily");
    const again = await sync("reviews_daily", ctx(), { state: first.result.state });
    expect(again.result.windows).toEqual([]);
  });
});

describe("judge-me review_products_daily", () => {
  it("cuts product reviews by Shopify product, with the latest title and handle, no store reviews", async () => {
    const { result, rows } = await sync("review_products_daily");
    expect(result.error).toBeUndefined();
    expect(rows.find((r) => r.date === "2026-03-02")).toEqual({
      date: "2026-03-02",
      productId: "7000000002",
      rating: 3,
      reviews: 1,
      ratingSum: 3,
      verifiedReviews: 1,
      productTitle: "Demo Linen Shirt (new)",
      productHandle: "demo-linen-shirt-new",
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
});

describe("judge-me access", () => {
  it("lists the one shop the token reaches by its name and domain only", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      { id: "demo-store.myshopify.com", name: "Demo Store", timeZone: null, currency: null },
    ]);
  });

  it("takes a shop domain as people copy it, and refuses what isn't one", () => {
    expect(normalizeShopDomain(" HTTPS://Demo-Store.myshopify.com/admin ")).toBe(
      "demo-store.myshopify.com",
    );
    expect(isShopDomain("demo-store.myshopify.com")).toBe(true);
    for (const bad of ["demo", "demo store.myshopify.com", "-demo.myshopify.com", "a..b"]) {
      expect(isShopDomain(bad), bad).toBe(false);
    }
  });

  it("refuses a token for another shop, and says a refused token needs pasting again", async () => {
    expect(
      await connector.check(ctx([], undefined, { shopDomain: "other.myshopify.com" })),
    ).toEqual({
      ok: false,
      reason: "this Judge.me token is for another shop than the connection's",
    });
    const refused = await connector.check(
      ctx([], async () => Response.json({ error: "nope" }, { status: 401 })),
    );
    expect(refused).toMatchObject({ ok: false, reason: expect.stringContaining("paste it again") });
  });

  it("fails rather than guess the day of a time without its zone", async () => {
    const bad: JudgeMeFixtures = {
      ...data,
      reviews: [{ ...data.reviews[0], created_at: "2026-12-01T10:00:00" }],
    };
    const { result } = await sync("reviews_daily", ctx([], replayJudgeMe(bad)));
    expect(String(result.error)).toContain("without a time zone");
  });

  it("fails rather than loop when every page is the same", async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ ...data.reviews[0], id: 1 + i }));
    const http = async (req: Request) =>
      new URL(req.url).pathname === "/api/v1/reviews"
        ? Response.json({ current_page: 1, per_page: 100, reviews: page })
        : Response.json(data.shop);
    const { result } = await sync("reviews_daily", ctx([], http));
    expect(String(result.error)).toContain("repeated a page");
  });
});
