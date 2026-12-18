// A dimension's ranking input (ADR 0043, Decision 7), per source, and each source's values ranked
// by it against a real database, inside its workspace only.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  webPageDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rankedValues, rankingInput } from "../src/ranking.ts";

describe("rankingInput", () => {
  it("ranks each family by its own measure, per source", () => {
    expect(rankingInput("web.page", "ga4")).toBe("page_views");
    expect(rankingInput("web.event_name", "ga4")).toBe("event_count");
    expect(rankingInput("web.landing_page", "ga4")).toBe("sessions");
    expect(rankingInput("web.campaign", "ga4")).toBe("sessions");
    expect(rankingInput("ad.ad_group", "google-ads")).toBe("spend");
    expect(rankingInput("product.sku", "shopify")).toBe("revenue");
    expect(rankingInput("order.utm_source", "shopify")).toBe("revenue");
    expect(rankingInput("search.query", "gsc")).toBe("search_clicks");
  });

  it("ranks a dimension two sources have by each one's own measure, never one for both", () => {
    expect(rankingInput("geo.country", "ga4")).toBe("sessions");
    expect(rankingInput("geo.country", "shopify")).toBe("revenue");
  });

  it("has none for a source without the dimension", () => {
    expect(rankingInput("web.page", "shopify")).toBeNull();
    expect(rankingInput("ad.ad_group", "ga4")).toBeNull();
  });
});

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const ga4 = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

describe.runIf(adminUrl)("rankedValues", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ranking");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: A,
        id: ga4,
        brandId: brand,
        provider: "ga4",
        externalAccountId: "p1",
        name: "Site",
      });
      await tx.execute(
        sql`select ensure_month_partitions('wh.web_page_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.insert(webPageDaily).values(
        [
          ["/a", 5],
          ["/b", 50],
          ["/c", 0],
        ].map(([pagePath, views]) => ({
          workspaceId: A,
          connectionId: ga4,
          date: "2026-03-02",
          pagePath: String(pagePath),
          channelGroup: "Direct",
          sourceTz: "America/New_York",
          screenPageViews: Number(views),
          eventCount: 0,
          keyEvents: "0",
          userEngagementSeconds: 0,
          runId: run,
        })),
      );
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  const read = (ws: string, dimension: string) =>
    c.tenant.withWorkspace(ws, (tx: ScopedTx) =>
      rankedValues(tx, brand, dimension, "2026-03-01", "2026-03-10", now),
    );

  it("lists a source's values by its input, biggest first, leaving out none", async () => {
    expect(await read(A, "web.page")).toEqual([
      {
        platform: "ga4",
        metric: "page_views",
        rows: [
          { value: "/b", total: "50" },
          { value: "/a", total: "5" },
        ],
      },
    ]);
  });

  it("has no list for a dimension no source of the brand has", async () => {
    expect(await read(A, "product.sku")).toEqual([]);
  });

  it("keeps another workspace out", async () => {
    await expect(read(B, "web.page")).resolves.toEqual([]);
  });
});
