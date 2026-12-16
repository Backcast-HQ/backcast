// Fields that read a source's own dimension (ADR 0043, step 1) against a real database: a field
// over GA4's page reads the page re-cut, keeps a raw value with a whole-value fallback, splits
// nothing that lacks the page, and stays inside its workspace.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  createField,
  webPageDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const google = randomUUID();
const ga4 = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const page = (pagePath: string, views: number, date = "2026-03-02") => ({
  workspaceId: A,
  connectionId: ga4,
  date,
  pagePath,
  channelGroup: "Organic Search",
  sourceTz: "America/New_York",
  screenPageViews: views,
  eventCount: views,
  keyEvents: "0",
  userEngagementSeconds: 0,
  runId: run,
});

describe.runIf(adminUrl)("fields that read a source's dimension", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["page_views"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const groups = (rows: readonly { dimensions?: Record<string, string | null> | undefined }[]) =>
    rows.map((r) => r.dimensions?.page_kind);

  beforeEach(() => void vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_field_dimensions");
    c = connect(db.appUrl, { max: 2 });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [google, "google-ads"],
          [ga4, "ga4"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.execute(
        sql`select ensure_month_partitions('wh.web_page_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx
        .insert(adCampaigns)
        .values({ workspaceId: A, connectionId: google, campaignId: "c1", name: "Brand" });
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: google,
        date: "2026-03-02",
        campaignId: "c1",
        sourceTz: "America/New_York",
        currency: "USD",
        impressions: 100,
        clicks: 10,
        spend: "10",
        runId: run,
      });
      await tx
        .insert(webPageDaily)
        .values([
          page("/contact", 5),
          page("/Quote ", 7),
          page("/blog/one", 20),
          page("/blog/two", 10, "2026-03-03"),
          page("/about", 3),
          page("(not set)", 2),
        ]);
      await createField(tx, A, brand, {
        key: "page_kind",
        label: "Page kind",
        rules: [
          {
            when: [{ field: "web.page", op: "starts_with", value: "/blog/" }],
            then: { value: "Blog" },
          },
          {
            when: [{ field: "web.page", op: "is_one_of", values: ["/contact", "/quote "] }],
            then: { value: "Lead pages" },
          },
        ],
        // The page itself when no rule names it: a new page shows, not a catch-all.
        fallback: { field: "web.page" },
      });
      await createField(tx, A, brand, {
        key: "lead_page",
        label: "Lead page",
        rules: [
          { when: [{ field: "page_kind", op: "is", value: "Lead pages" }], then: { value: "yes" } },
        ],
        fallback: { value: "no" },
      });
      // Reads GA4's page and the ad platforms' campaign, each source by what it carries.
      await createField(tx, A, brand, {
        key: "touch",
        label: "Touch",
        rules: [
          {
            when: [{ field: "web.page", op: "starts_with", value: "/blog/" }],
            then: { value: "Blog" },
          },
          {
            when: [{ field: "campaign_name", op: "is", value: "Brand" }],
            then: { value: "Brand search" },
          },
        ],
        fallback: { value: "Other" },
      });
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("groups page views by a field over the page, keeping a page no rule names", async () => {
    const result = await query({ groupBy: "page_kind" });
    expect(result.warnings).toEqual([]);
    expect(result.rows.map((r) => [r.dimensions?.page_kind, r.values.page_views])).toEqual([
      ["/about", "3"],
      ["Blog", "30"],
      // Text comparisons ignore case: "/Quote " is "/quote ".
      ["Lead pages", "12"],
      [null, "2"],
    ]);
  });

  it("filters by it, and by a field that reads it", async () => {
    const blog = await query({ filter: { dimension: "page_kind", values: ["Blog"] } });
    expect(blog.rows.map((r) => r.values.page_views)).toEqual(["30"]);
    const lead = await query({ groupBy: "lead_page" });
    expect(lead.rows.map((r) => [r.dimensions?.lead_page, r.values.page_views])).toEqual([
      ["no", "35"],
      ["yes", "12"],
    ]);
  });

  it("answers null for a metric with no page, never an unsplit total", async () => {
    const result = await query({ metrics: ["spend", "sessions"], groupBy: "page_kind" });
    expect(groups(result.rows).every((g) => g === undefined || typeof g === "string")).toBe(true);
    for (const r of result.rows) {
      expect(r.values.spend).toBeNull();
      expect(r.values.sessions).toBeNull();
    }
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "not_by_dimension",
          metric: "spend",
          dimension: "page_kind",
        }),
        expect.objectContaining({
          code: "not_by_dimension",
          metric: "sessions",
          dimension: "page_kind",
        }),
      ]),
    );
  });

  it("groups each source by what it carries, never adding one source to another", async () => {
    const result = await query({ metrics: ["page_views", "spend"], groupBy: "touch" });
    expect(result.warnings).toEqual([]);
    expect(
      result.rows.map((r) => [r.dimensions?.touch, r.values.page_views, r.values.spend]),
    ).toEqual([
      // GA4's pages: no campaign, so the campaign rule isn't met. Google's campaign: no page.
      ["Blog", "30", null],
      ["Brand search", null, "10"],
      ["Other", "17", null],
    ]);
  });

  it("puts a source with none of a field's reads under its fallback", async () => {
    const result = await query({ metrics: ["spend"], groupBy: "lead_page" });
    expect(result.warnings).toEqual([]);
    expect(result.rows.map((r) => [r.dimensions?.lead_page, r.values.spend])).toEqual([
      ["no", "10"],
    ]);
  });

  it("waits for lookup tables: without them, a field must find all it reads on one source", async () => {
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "off");
    const result = await query({ metrics: ["page_views"], groupBy: "touch" });
    expect(result.rows.every((r) => r.values.page_views === null)).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", metric: "page_views" }),
    );
  });

  it("keeps another workspace out", async () => {
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        queryMetrics(tx, {
          brandId: brand,
          metrics: ["page_views"],
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          groupBy: "page_kind",
        }),
      ),
    ).rejects.toThrow(/not found/);
  });
});
