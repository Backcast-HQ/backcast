// Timeline flags through the query API (ADR 0053): a query gets the flags of the sources its
// metrics read and the brand's notes; a Meta Ads metric never gets Google's; a reader outside the
// team gets shared notes only; a platform filter narrows them; posts fall on their publish day in
// the brand's zone; kinds can be picked. Tenant isolation too. Ids, names and text are made up.
import { randomUUID } from "node:crypto";
import {
  adCampaigns,
  adChangeEvents,
  adDaily,
  adGroups,
  ads,
  brands,
  connect,
  connections,
  createBrandNote,
  effortLinks,
  efforts,
  socialPosts,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import type { QueryRequest } from "@backcast/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryFlags, queryMetrics, runQuery, type FlagQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const meta = randomUUID();
const google = randomUUID();
const insta = randomUUID();
const metaB = randomUUID();
const run = randomUUID();

/** An ad's row on a day, with impressions. */
const adDay = (date: string, adId: string, adGroupId: string, impressions = 100) => ({
  workspaceId: A,
  connectionId: meta,
  date,
  campaignId: "m1",
  adGroupId,
  adId,
  sourceTz: "America/Los_Angeles",
  currency: "USD",
  impressions,
  spend: "10",
  runId: run,
});

describe.runIf(adminUrl)("timeline flags", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const flags = (q: Partial<FlagQuery>, ws = A) =>
    c.tenant.withWorkspace(ws, async (tx: ScopedTx) =>
      (
        await queryFlags(tx, {
          brandId: brandA,
          from: "2026-03-01",
          to: "2026-03-31",
          kinds: true,
          sources: [],
          reader: "internal",
          ...q,
        })
      ).flags.map((f) => [f.date, f.kind, f.source, f.object?.name ?? f.label]),
    );
  const ask = (request: Partial<QueryRequest>, reader: "internal" | "shared" = "internal") =>
    c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      runQuery(
        tx,
        {
          brand_id: brandA,
          metrics: ["spend@meta-ads"],
          from: "2026-03-01",
          to: "2026-03-31",
          granularity: "day",
          ...request,
        },
        { reader, now: new Date("2026-04-20T12:00:00Z") },
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_flags");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [meta, "meta-ads"],
          [google, "google-ads"],
          [insta, "instagram"],
        ],
      ],
      [B, "bravo", brandB, [[metaB, "meta-ads"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Chicago",
          reportingCurrency: "USD",
        });
        for (const [id, provider] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: `${slug} ${provider}`,
          });
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      const note = (input: Parameters<typeof createBrandNote>[1]["input"]) =>
        createBrandNote(tx, { brandId: brandA, input, by: null, mayShare: true });
      await note({ date: "2026-03-12", text: "Site migration" });
      await note({ date: "2026-03-01", through: "2026-03-07", text: "Spring sale", shared: true });
      await note({ date: "2026-03-20", text: "Meta budget up", connection_id: meta });
      await note({ date: "2026-03-21", text: "Google bids changed", connection_id: google });
      await note({ date: "2026-04-02", text: "After the range" });
      for (const [id, name, conn, startsOn, endsOn] of [
        [randomUUID(), "Spring prospecting", meta, "2026-03-03", "2026-03-18"],
        [randomUUID(), "Brand search", google, "2026-03-05", null],
        [randomUUID(), "Evergreen", meta, "2026-01-10", null],
      ] as const) {
        await tx.insert(efforts).values({
          workspaceId: A,
          id,
          brandId: brandA,
          name,
          channel: "paid_social",
          origin: "discovered",
          startsOn,
          endsOn,
        });
        await tx.insert(effortLinks).values({
          workspaceId: A,
          brandId: brandA,
          connectionId: conn,
          objectType: "ad_campaign",
          externalId: name,
          effortId: id,
        });
      }
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_daily'::regclass, '2026-02-01', '2026-04-30')`,
      );
      await tx.insert(adGroups).values([
        { workspaceId: A, connectionId: meta, adGroupId: "s1", campaignId: "m1", name: "UGC set" },
        { workspaceId: A, connectionId: meta, adGroupId: "s2", campaignId: "m1", name: "Static" },
      ]);
      await tx.insert(ads).values(
        [
          ["a0", "s2", "Evergreen static"],
          ["a1", "s1", "Unboxing"],
          ["a2", "s1", "Review"],
          ["a3", "s2", "Price card"],
        ].map(([adId = "", adGroupId, name = ""]) => ({
          workspaceId: A,
          connectionId: meta,
          adId,
          adGroupId,
          campaignId: "m1",
          name,
        })),
      );
      await tx.insert(adDaily).values([
        // The account's first day loaded: an ad serving then had started before it.
        adDay("2026-02-20", "a0", "s2"),
        adDay("2026-03-10", "a0", "s2"),
        // Two launches in one ad set on one day are a refresh.
        adDay("2026-03-10", "a1", "s1"),
        adDay("2026-03-10", "a2", "s1"),
        adDay("2026-03-11", "a2", "s1"),
        // A launch, then nothing for 7 days after the 12th: stopped on the 12th.
        adDay("2026-03-12", "a3", "s2"),
        adDay("2026-03-25", "a1", "s1"),
        // A row with no impressions is no day served.
        adDay("2026-03-26", "a2", "s1", 0),
      ]);
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_change_events'::regclass, '2026-03-01', '2026-03-31')`,
      );
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Brand search" },
      ]);
      const changed = {
        workspaceId: A,
        reportTz: "America/Chicago",
        runId: run,
      };
      await tx.insert(adChangeEvents).values([
        {
          ...changed,
          connectionId: google,
          eventId: "g#budget",
          changedAt: new Date("2026-03-14T15:00:00Z"),
          reportDate: "2026-03-14",
          precision: "exact",
          origin: "log",
          level: "campaign",
          campaignId: "g1",
          changeKind: "budget",
          oldValue: "50",
          newValue: "80",
        },
        {
          ...changed,
          connectionId: meta,
          eventId: "snapshot:ad_group:s1:status:2026-03-15",
          changedAt: null,
          reportDate: "2026-03-15",
          precision: "on_or_before",
          origin: "snapshot",
          level: "ad_group",
          campaignId: "m1",
          adGroupId: "s1",
          changeKind: "status",
          oldValue: "ACTIVE",
          newValue: "PAUSED",
        },
        {
          ...changed,
          connectionId: meta,
          eventId: "m#created",
          changedAt: new Date("2026-03-16T15:00:00Z"),
          reportDate: "2026-03-16",
          precision: "exact",
          origin: "log",
          level: "campaign",
          campaignId: "m1",
          changeKind: "status",
          newValue: "CREATED",
        },
      ]);
      await tx.insert(syncState).values({
        workspaceId: A,
        connectionId: meta,
        stream: "change_events",
        cursor: JSON.stringify({ denied: ["ads_read"] }),
      });
      // 04:30 UTC on the 10th is the 9th in Chicago.
      await tx.insert(socialPosts).values([
        {
          workspaceId: A,
          connectionId: insta,
          postId: "17900000000000001",
          accountId: "1789",
          title: "New flavor drop",
          publishedAt: "2026-03-10T04:30:00Z",
        },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      createBrandNote(tx, {
        brandId: brandB,
        input: { date: "2026-03-12", text: "B's" },
        by: null,
        mayShare: true,
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("gives a Meta query Meta's flags and the brand's notes, never Google's", async () => {
    const kinds = ["note", "effort_started", "effort_ended"] as const;
    expect(await flags({ sources: ["meta-ads"], kinds })).toEqual([
      ["2026-03-01", "note", null, "Spring sale"],
      ["2026-03-03", "effort_started", "meta-ads", "Spring prospecting"],
      ["2026-03-12", "note", null, "Site migration"],
      ["2026-03-18", "effort_ended", "meta-ads", "Spring prospecting"],
      ["2026-03-20", "note", "meta-ads", "Meta budget up"],
    ]);
    expect(await flags({ sources: ["google-ads"], kinds })).toEqual([
      ["2026-03-01", "note", null, "Spring sale"],
      ["2026-03-05", "effort_started", "google-ads", "Brand search"],
      ["2026-03-12", "note", null, "Site migration"],
      ["2026-03-21", "note", "google-ads", "Google bids changed"],
    ]);
  });

  it("puts a post on its publish day in the brand's zone, and picks kinds", async () => {
    expect(await flags({ sources: ["instagram"], kinds: ["post_published"] })).toEqual([
      ["2026-03-09", "post_published", "instagram", "New flavor drop"],
    ]);
  });

  it("answers flags beside the rows through runQuery, shared notes only for a reader outside the team", async () => {
    const internal = await ask({ flags: ["note"] });
    expect(internal.flags?.map((f) => f.label)).toEqual([
      "Spring sale",
      "Site migration",
      "Meta budget up",
    ]);
    expect(internal.flags?.[0]).toMatchObject({
      through: "2026-03-07",
      note: { shared: true },
      connection_id: null,
    });
    const shared = await ask({ flags: true }, "shared");
    expect(shared.flags?.filter((f) => f.kind === "note").map((f) => f.label)).toEqual([
      "Spring sale",
    ]);
    // Without `flags`, none.
    expect((await ask({})).flags).toBeUndefined();
    // A platform filter narrows them as it narrows the metrics.
    const filtered = await ask({
      metrics: ["spend@meta-ads", "spend@google-ads"],
      flags: ["effort_started"],
      filter: { dimension: "platform", values: ["google-ads"] },
    });
    expect(filtered.flags?.map((f) => f.object?.name)).toEqual(["Brand search"]);
  });

  it("flags creative launches, refreshes and stops from each ad's days with impressions", async () => {
    const creative = await c.tenant.withWorkspace(
      A,
      async (tx: ScopedTx) =>
        (
          await queryFlags(tx, {
            brandId: brandA,
            from: "2026-03-01",
            to: "2026-03-31",
            kinds: ["creative_launched", "creative_refresh", "creative_stopped"],
            sources: ["meta-ads"],
            reader: "internal",
            completeThrough: "2026-03-28",
          })
        ).flags,
    );
    expect(
      creative.map((f) => [f.date, f.kind, f.label, f.object?.name, f.ads?.map((a) => a.name)]),
    ).toEqual([
      [
        "2026-03-10",
        "creative_refresh",
        "Creative refresh: 2 ads",
        "UGC set",
        ["Unboxing", "Review"],
      ],
      ["2026-03-10", "creative_stopped", "Creative stopped", "Evergreen static", undefined],
      ["2026-03-11", "creative_stopped", "Creative stopped", "Review", undefined],
      ["2026-03-12", "creative_launched", "Creative launched", "Price card", undefined],
      ["2026-03-12", "creative_stopped", "Creative stopped", "Price card", undefined],
    ]);
    // Without 7 days after it, an ad's last day isn't a stop yet: the 11th needs the 18th.
    const early = await flags({
      sources: ["meta-ads"],
      kinds: ["creative_stopped"],
      completeThrough: "2026-03-17",
    });
    expect(early.map((f) => f[3])).toEqual(["Evergreen static"]);
  });

  it("counts ads launched by their first day with impressions, by ad set", async () => {
    const result = await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId: brandA,
        metrics: ["ads_launched"],
        from: "2026-02-01",
        to: "2026-03-31",
        granularity: "total",
        groupBy: "ad.ad_group",
        now: new Date("2026-04-20T12:00:00Z"),
      }),
    );
    expect(
      Object.fromEntries(
        result.rows.map((r) => [r.dimensions?.["ad.ad_group"], r.values.ads_launched]),
      ),
    ).toEqual({ "UGC set": "2", Static: "1" });
  });

  it("flags campaign changes of the sources read, named, with how precise each day is", async () => {
    const meta = await ask({ flags: ["campaign_change"] });
    expect(
      meta.flags?.map((f) => [
        f.date,
        f.label,
        f.object?.name,
        f.change?.precision,
        f.change?.new_value,
      ]),
    ).toEqual([
      ["2026-03-15", "Ad set status changed", "UGC set", "on_or_before", "PAUSED"],
      ["2026-03-16", "Campaign created", "Prospecting", "exact", "CREATED"],
    ]);
    // Meta's activity log can't be read: its changes come from the snapshots, and it says so.
    expect(meta.meta.warnings).toContainEqual({
      code: "change_log_unavailable",
      connection_id: meta.flags?.[0]?.connection_id,
      provider: "meta-ads",
      fallback: "snapshot",
    });
    const logged = await ask({ metrics: ["spend@google-ads"], flags: ["campaign_change"] });
    expect(logged.flags?.map((f) => [f.label, f.change])).toEqual([
      [
        "Campaign budget changed",
        { kind: "budget", old_value: "50", new_value: "80", precision: "exact" },
      ],
    ]);
    expect(logged.meta.warnings.some((w) => w.code === "change_log_unavailable")).toBe(false);
    // Once Google's change log is refused, its changes come from its settings snapshots too.
    await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: google,
        stream: "change_events",
        cursor: JSON.stringify({ denied: ["change_event"] }),
      }),
    );
    const refused = await ask({ metrics: ["spend@google-ads"], flags: ["campaign_change"] });
    expect(refused.meta.warnings).toContainEqual({
      code: "change_log_unavailable",
      connection_id: google,
      provider: "google-ads",
      fallback: "snapshot",
    });
  });

  it("keeps each workspace's flags to itself", async () => {
    expect(await flags({ sources: ["meta-ads"] }, B)).toEqual([]);
  });
});
