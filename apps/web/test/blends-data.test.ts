// The Fields page's blends against a real database (ADR 0042): each blend's value with its parts
// through the semantic layer, who made and changed it and its change log, the parts the brand can
// pick, and nothing of another workspace's.
import { randomUUID } from "node:crypto";
import {
  acceptBlendOffer,
  adCampaignDaily,
  brands,
  connect,
  connections,
  createBlend,
  engagements,
  memberships,
  setBlendArchived,
  targets,
  updateBlend,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkBlend, offerReadyMadeBlends } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBlends } from "../lib/blends-data.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const now = new Date("2026-04-10T12:00:00Z");
const days = { from: "2026-03-01", to: "2026-03-31" };
const formatTime = (at: Date) => at.toISOString().slice(0, 10);

describe.runIf(adminUrl)("loadBlends", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  let spendBlend = "";

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_blends");
    conn = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    for (const [ws, brand, user, name] of [
      [A, brandA, userA, "Ana"],
      [B, brandB, userB, "Bo"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) =>
        tx.insert(users).values({ id: user, email: `${user}@example.com`, name }),
      );
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: ws, slug: ws });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const [provider, spend] of [
          ["google-ads", "100.50"],
          ["meta-ads", "40.25"],
        ] as const) {
          const id = randomUUID();
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: provider,
            name: provider,
          });
          await tx.insert(adCampaignDaily).values({
            workspaceId: ws,
            connectionId: id,
            date: "2026-03-10",
            campaignId: "c1",
            sourceTz: "UTC",
            currency: "USD",
            impressions: 1000,
            clicks: ws === A ? 10 : 99,
            spend: ws === A ? spend : "999",
            runId: randomUUID(),
          });
        }
      });
    }
    spendBlend = await inA((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA,
          userId: userA,
          blend: {
            key: "total_ad_spend",
            label: "Total ad spend",
            direction: "neutral",
            definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
          },
        },
        checkBlend,
      ),
    );
    await inA(async (tx) => {
      await updateBlend(
        tx,
        spendBlend,
        userA,
        {
          label: "Ad spend",
          direction: "neutral",
          definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
        },
        checkBlend,
      );
      const cpc = await createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brandA,
          userId: userA,
          blend: {
            key: "cpc",
            label: "Cost per click",
            direction: "down",
            definition: {
              kind: "ratio",
              numerator: ["spend@google-ads", "spend@meta-ads"],
              denominator: ["clicks@google-ads", "clicks@meta-ads", "clicks@tiktok-ads"],
              multiplier: 1,
            },
          },
        },
        checkBlend,
      );
      await setBlendArchived(tx, cpc, userA, true);
      await createBlend(
        tx,
        {
          workspaceId: A,
          brandId: null,
          userId: userA,
          blend: {
            key: "clicks_total",
            label: "Clicks",
            direction: "up",
            definition: { kind: "sum", parts: ["clicks@google-ads", "clicks@meta-ads"] },
          },
        },
        checkBlend,
      );
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("answers each blend with its parts, who made it, and its change log", async () => {
    const data = await inA((tx) => loadBlends(tx, brandA, days, { now, formatTime }));
    const [cpc, spend] = data.blends;
    expect(spend).toMatchObject({
      key: "total_ad_spend",
      label: "Ad spend",
      unit: "currency",
      value: "140.75",
      archived: false,
      madeBy: "Ana",
      changedBy: "Ana",
    });
    expect(spend?.parts.map((p) => [p.label, p.value])).toEqual([
      ["Spend · Google Ads", "100.5"],
      ["Spend · Meta Ads", "40.25"],
    ]);
    expect(spend?.changes.map((c) => c.lines)).toEqual([
      ["Renamed from “Total ad spend” to “Ad spend”"],
      ["Made “Total ad spend” as a sum: Spend · Google Ads + Spend · Meta Ads"],
    ]);
    // Archived blends still answer; a part the brand has no source for is no data, not 0.
    expect(cpc).toMatchObject({ key: "cpc", archived: true, unit: "currency" });
    expect(cpc?.value).toBe("7.0375");
    expect(cpc?.parts.find((p) => p.key === "clicks@tiktok-ads")).toMatchObject({
      side: "denominator",
      label: "Clicks · TikTok Ads",
      value: null,
    });
    expect(cpc?.changes[0]?.lines).toEqual(["Archived"]);
  });

  it("says what reads each blend, so only a blend nothing reads can be deleted", async () => {
    const readers = async () =>
      Object.fromEntries(
        (await inA((tx) => loadBlends(tx, brandA, days, { now, formatTime }))).blends.map((b) => [
          b.key,
          b.readers,
        ]),
      );
    expect(await readers()).toEqual({ cpc: [], total_ad_spend: [] });
    const engagement = randomUUID();
    await inA(async (tx) => {
      await tx
        .insert(engagements)
        .values({ workspaceId: A, id: engagement, brandId: brandA, name: "Autumn" });
      await tx.insert(targets).values({
        workspaceId: A,
        id: randomUUID(),
        brandId: brandA,
        engagementId: engagement,
        metricKey: "blend.total_ad_spend",
        rule: "stay_below",
        period: "month",
        reads: "brand",
      });
    });
    expect(await readers()).toEqual({ cpc: [], total_ad_spend: ["a target on “Autumn”"] });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query("delete from engagements where id = $1", [engagement]);
    await admin.end();
    expect((await readers()).total_ad_spend).toEqual([]);
  });

  it("lists the workspace's templates and the parts the brand can pick", async () => {
    const data = await inA((tx) => loadBlends(tx, brandA, days, { now, formatTime }));
    expect(data.templates.map((t) => [t.key, t.value])).toEqual([["clicks_total", null]]);
    const spend = data.options.filter((o) => o.metric === "Spend");
    expect(spend.map((o) => o.key)).toEqual(["spend@google-ads", "spend@meta-ads"]);
    expect(data.options.some((o) => o.key.startsWith("roas@"))).toBe(false);
    expect(data.options.some((o) => o.key.endsWith("@shopify"))).toBe(false);
  });

  it("shows another workspace nothing of these blends", async () => {
    const theirs = await conn.tenant.withWorkspace(B, (tx) =>
      loadBlends(tx, brandB, days, { now, formatTime }),
    );
    expect(theirs.blends).toEqual([]);
    expect(theirs.templates).toEqual([]);
    // Asking for this brand from the other workspace finds nothing either.
    const across = await conn.tenant.withWorkspace(B, (tx) =>
      loadBlends(tx, brandA, days, { now, formatTime }),
    );
    expect(across.blends).toEqual([]);
    expect(across.options).toEqual([]);
  });

  it("shows open ready-made offers with each part's value, and the template of one accepted", async () => {
    const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
    const load = () => inB((tx) => loadBlends(tx, brandB, days, { now, formatTime }));
    await inB((tx) =>
      offerReadyMadeBlends(tx, { workspaceId: B, brandId: brandB, origin: "setup" }),
    );
    // A has its own total_ad_spend blend, so it's offered nothing over it.
    await inA((tx) =>
      offerReadyMadeBlends(tx, { workspaceId: A, brandId: brandA, origin: "setup" }),
    );
    expect((await inA((tx) => loadBlends(tx, brandA, days, { now, formatTime }))).offers).toEqual(
      [],
    );

    const { offers, blends } = await load();
    expect(blends).toEqual([]);
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ key: "total_ad_spend", label: "Total ad spend" });
    expect(offers[0]?.parts.map((p) => [p.label, p.value])).toEqual([
      ["Spend · Google Ads", "999"],
      ["Spend · Meta Ads", "999"],
    ]);
    // Another workspace never sees them.
    expect((await inA((tx) => loadBlends(tx, brandB, days, { now, formatTime }))).offers).toEqual(
      [],
    );

    await inB((tx) => acceptBlendOffer(tx, offers[0]?.id ?? "", userB, checkBlend));
    const after = await load();
    expect(after.offers).toEqual([]);
    expect(after.blends[0]).toMatchObject({
      key: "total_ad_spend",
      templateKey: "total-ad-spend",
      templateLabel: "Total ad spend",
      madeBy: "Bo",
      value: "1998",
    });
  });
});
