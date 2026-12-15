// A lookup's values without a name (ADR 0043, step 6) against a real database: its own source's
// values of its dimension, ranked by the source's ranking input, the named ones dropped ignoring
// case and spaces, with the days each was seen and the share unnamed. Another source's rows never
// count, and another workspace sees nothing.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { unnamedValues } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const meta = randomUUID();
const google = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "UTC";

const spend = (connectionId: string, campaignId: string, date: string, amount: string) => ({
  workspaceId: A,
  connectionId,
  date,
  campaignId,
  sourceTz: tz,
  currency: "USD",
  impressions: 10,
  clicks: 1,
  spend: amount,
  runId: run,
});

describe.runIf(adminUrl)("unnamedValues", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const lookup = {
    source: "meta-ads",
    dimension: "campaign_id",
    entries: [{ key: " M1", value: "Prospecting" }],
  };

  beforeEach(() => void vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_unnamed");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [meta, "meta-ads"],
          [google, "google-ads"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: provider,
        })),
      );
      await tx
        .insert(adCampaignDaily)
        .values([
          spend(meta, "m1", "2026-03-02", "50"),
          spend(meta, "m2", "2026-03-02", "20"),
          spend(meta, "m2", "2026-03-03", "10"),
          spend(meta, "m3", "2026-03-03", "20"),
          spend(google, "g1", "2026-03-02", "900"),
        ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists its own source's unnamed values by spend, with the days each was seen", async () => {
    const result = await c.tenant.withWorkspace(A, (tx) =>
      unnamedValues(tx, brand, lookup, "2026-03-01", "2026-03-10", now),
    );
    expect(result).toEqual({
      metric: "spend",
      total: "100",
      unnamedTotal: "50",
      unnamedCount: 2,
      values: [
        { value: "m2", total: "30", days: 2 },
        { value: "m3", total: "20", days: 1 },
      ],
    });
  });

  it("answers null for a source the brand doesn't have", async () => {
    const result = await c.tenant.withWorkspace(A, (tx) =>
      unnamedValues(
        tx,
        brand,
        { ...lookup, source: "tiktok-ads" },
        "2026-03-01",
        "2026-03-10",
        now,
      ),
    );
    expect(result).toBeNull();
  });

  it("keeps another workspace out", async () => {
    const result = await c.tenant.withWorkspace(B, (tx) =>
      unnamedValues(tx, brand, lookup, "2026-03-01", "2026-03-10", now),
    );
    expect(result).toBeNull();
  });
});
