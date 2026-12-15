// Accepting a ready-made blend points the targets that waited for it at the blend (ADR 0042, step
// 7): those on the total it stands for, while that total adds several of the brand's sources.
// Targets that measure something else stay, one whose engagement already has a target on the blend
// stays, and another workspace's targets are never touched.
import { randomUUID } from "node:crypto";
import {
  acceptBlendOffer,
  brands,
  connect,
  connections,
  listBlendOffers,
  listTargetChanges,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget, listTargets, type NewTarget } from "@backcast/goals";
import { checkBlend, offerReadyMadeBlends } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pointTargetsAtAcceptedBlend } from "../lib/blend-targets.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const TODAY = "2026-12-15";

describe.runIf(adminUrl)("targets pointed at an accepted blend", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const ids: Record<string, string> = {};
  let otherEngagement = "";
  let bTarget = "";

  /** Accepts the brand's open offer of a key and points its targets, as the Accept button does. */
  const accept = (ws: string, brandId: string, key: string) =>
    inWs(ws, async (tx) => {
      const offer = (await listBlendOffers(tx, brandId, "open")).find((o) => o.blend.key === key);
      if (!offer) throw new Error(`no open offer of ${key}`);
      await acceptBlendOffer(tx, offer.id, user, checkBlend);
      const blend = { ...offer, key: offer.blend.key };
      return pointTargetsAtAcceptedBlend(tx, brandId, blend, TODAY, user);
    });
  const keys = (ws: string, brandId: string) =>
    inWs(ws, async (tx) =>
      Object.fromEntries(
        (await listTargets(tx, brandId, { reader: "internal", day: TODAY })).map((t) => [
          t.id,
          [t.metricKey, t.revenueScope],
        ]),
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_blend_targets");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, b, providers] of [
      [A, brand, ["google-ads", "meta-ads", "shopify"]],
      [B, brandB, ["google-ads", "meta-ads", "shopify"]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `p${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          providers.map((provider) => ({
            workspaceId: ws,
            id: randomUUID(),
            brandId: b,
            provider,
            externalAccountId: `${provider}-${b}`,
            name: provider,
          })),
        );
        await offerReadyMadeBlends(tx, { workspaceId: ws, brandId: b, origin: "setup" });
      });
    }
    await inWs(A, async (tx) => {
      const engagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Autumn",
      });
      otherEngagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Winter",
      });
      const target = (over: Partial<NewTarget> & Pick<NewTarget, "metricKey">) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          engagementId: engagement,
          rule: "reach",
          period: "month",
          value: "100",
          validFrom: "2026-11-01",
          ...over,
        });
      ids.spend = await target({ metricKey: "spend", rule: "stay_below" });
      ids.spendQuarter = await target({ metricKey: "spend", period: "quarter" });
      ids.roas = await target({ metricKey: "roas", revenueScope: "whole_store" });
      ids.roasAttributed = await target({ metricKey: "roas", revenueScope: "attributed" });
      ids.roasGross = await target({ metricKey: "roas", revenueBasis: "gross" });
      ids.revenue = await target({ metricKey: "revenue" });
      ids.efforts = await createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: otherEngagement,
        reads: "efforts",
        metricKey: "spend",
        rule: "reach",
        period: "month",
        value: "100",
        validFrom: "2026-11-01",
      });
      // Winter already has a target on the blend for the quarter: its quarter spend target stays.
      ids.winterSpend = await createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: otherEngagement,
        metricKey: "spend",
        rule: "reach",
        period: "quarter",
        value: "100",
        validFrom: "2026-11-01",
      });
      ids.winterBlend = await createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: otherEngagement,
        metricKey: "blend.total_ad_spend",
        rule: "reach",
        period: "quarter",
        value: "100",
        validFrom: "2026-11-01",
      });
    });
    await inWs(B, async (tx) => {
      const engagement = await createEngagement(tx, {
        workspaceId: B,
        brandId: brandB,
        name: "Autumn",
      });
      bTarget = await createTarget(tx, {
        workspaceId: B,
        brandId: brandB,
        engagementId: engagement,
        metricKey: "spend",
        rule: "reach",
        period: "month",
        value: "100",
        validFrom: "2026-11-01",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("points the targets on the total a blend stands for at it, and leaves the rest", async () => {
    const moved = await accept(A, brand, "total_ad_spend");
    expect(moved.sort()).toEqual([ids.spend, ids.spendQuarter].sort());
    const after = await keys(A, brand);
    expect(after[ids.spend ?? ""]).toEqual(["blend.total_ad_spend", null]);
    expect(after[ids.spendQuarter ?? ""]).toEqual(["blend.total_ad_spend", null]);
    // Reading only Winter's efforts, and Winter's quarter that already reads the blend: unchanged.
    expect(after[ids.efforts ?? ""]).toEqual(["spend", null]);
    expect(after[ids.winterSpend ?? ""]).toEqual(["spend", null]);
    // Each move is in the target's change log, as the member who accepted (ADR 0042).
    const log = await inWs(A, (tx) => listTargetChanges(tx, brand));
    expect(log.get(ids.spend ?? "")).toEqual([
      expect.objectContaining({
        detail: { action: "blend", from: "spend", to: "blend.total_ad_spend" },
        changedBy: "owner@example.com",
        byBackcast: false,
      }),
    ]);
    expect(log.has(ids.efforts ?? "")).toBe(false);
  });

  it("moves whole-store ROAS on net sales to MER, never attributed or gross ROAS", async () => {
    expect(await accept(A, brand, "mer")).toEqual([ids.roas]);
    const after = await keys(A, brand);
    expect(after[ids.roas ?? ""]).toEqual(["blend.mer", null]);
    expect(after[ids.roasAttributed ?? ""]).toEqual(["roas", "attributed"]);
    expect(after[ids.roasGross ?? ""]).toEqual(["roas", null]);
    expect(after[ids.revenue ?? ""]).toEqual(["revenue", null]);
  });

  it("never touches another workspace's targets", async () => {
    // Workspace B's brand, asked from workspace A: row level security leaves nothing to move.
    expect(
      await inWs(A, (tx) =>
        pointTargetsAtAcceptedBlend(
          tx,
          brandB,
          { templateKey: "total-ad-spend", key: "total_ad_spend" },
          TODAY,
          user,
        ),
      ),
    ).toEqual([]);
    expect((await keys(B, brandB))[bTarget]).toEqual(["spend", null]);
    // B's own acceptance moves B's target only.
    expect(await accept(B, brandB, "total_ad_spend")).toEqual([bTarget]);
  });
});
