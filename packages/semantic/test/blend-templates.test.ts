// Ready-made blends (ADR 0042, Decision 5): built only from the sources a brand has, each with
// more than one source, and offered (never applied) against a real database, with the re-offer
// rules and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  acceptBlendOffer,
  brands,
  connect,
  connections,
  createBlend,
  declineBlendOffer,
  listBlendOffers,
  listBlends,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BLEND_TEMPLATES,
  blendTemplate,
  checkBlend,
  offerReadyMadeBlends,
  readyMadeBlends,
} from "../src/index.ts";

const sources = (entries: Record<string, string[]>) => new Map(Object.entries(entries));

describe("the ready-made blends", () => {
  it("are the three that replace the Overview's cross-source tiles, each one checkBlend takes", () => {
    expect(BLEND_TEMPLATES.map((t) => t.key)).toEqual(["total-ad-spend", "mer", "cost-per-order"]);
    expect(blendTemplate("mer")?.label).toBe("Whole-store ROAS (MER)");
    const all = readyMadeBlends(
      sources({
        spend: ["spend@google-ads", "spend@meta-ads"],
        revenue: ["revenue@google-ads", "revenue@meta-ads", "revenue@shopify"],
        orders: ["orders@meta-ads", "orders@shopify"],
      }),
    );
    expect(all.map((o) => o.blend)).toEqual([
      {
        key: "total_ad_spend",
        label: "Total ad spend",
        direction: "neutral",
        definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
      },
      {
        key: "mer",
        label: "Whole-store ROAS (MER)",
        direction: "up",
        definition: {
          kind: "ratio",
          numerator: ["revenue@shopify"],
          denominator: ["spend@google-ads", "spend@meta-ads"],
          multiplier: 1,
        },
      },
      {
        key: "cost_per_order",
        label: "Cost per order",
        direction: "down",
        definition: {
          kind: "ratio",
          numerator: ["spend@google-ads", "spend@meta-ads"],
          denominator: ["orders@shopify"],
          multiplier: 1,
        },
      },
    ]);
    for (const o of all) {
      expect(o.templateKey).toBe(o.blend.key.replaceAll("_", "-"));
      expect(checkBlend(o.blend.definition, { template: false })).toBeNull();
    }
  });

  it("take only the sources the brand has, and never a platform's own revenue or orders", () => {
    const one = readyMadeBlends(
      sources({
        spend: ["spend@meta-ads"],
        revenue: ["revenue@meta-ads", "revenue@shopify"],
        orders: ["orders@meta-ads", "orders@shopify"],
      }),
    );
    // One ad platform: no total of it, but Shopify and Meta are two sources.
    expect(one.map((o) => o.blend.key)).toEqual(["mer", "cost_per_order"]);
    expect(one[0]?.blend.definition).toMatchObject({
      numerator: ["revenue@shopify"],
      denominator: ["spend@meta-ads"],
    });
  });

  it("offer nothing a brand's sources can't make", () => {
    expect(readyMadeBlends(sources({}))).toEqual([]);
    // No Shopify: only the total of the ad platforms.
    expect(
      readyMadeBlends(
        sources({
          spend: ["spend@google-ads", "spend@tiktok-ads"],
          revenue: ["revenue@google-ads"],
          orders: ["orders@google-ads"],
        }),
      ).map((o) => o.blend.key),
    ).toEqual(["total_ad_spend"]);
    // Shopify and no ad platform.
    expect(
      readyMadeBlends(sources({ revenue: ["revenue@shopify"], orders: ["orders@shopify"] })),
    ).toEqual([]);
  });
});

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const tz = "America/New_York";

describe.runIf(adminUrl)("offering ready-made blends", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const offer = (workspaceId = A, brandId = brand) =>
    c.tenant.withWorkspace(workspaceId, (tx) =>
      offerReadyMadeBlends(tx, { workspaceId, brandId, origin: "setup" }),
    );
  const addConnection = (workspaceId: string, brandId: string, provider: string) =>
    c.tenant.withWorkspace(workspaceId, async (tx) => {
      const id = randomUUID();
      await tx.insert(connections).values({
        workspaceId,
        id,
        brandId,
        provider,
        externalAccountId: id,
        name: provider,
        accountTimeZone: tz,
      });
      return id;
    });
  const offers = () => inA((tx) => listBlendOffers(tx, brand));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_blend_templates");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, user, email] of [
      [A, brand, userA, "a@example.com"],
      [B, brandB, userB, "b@example.com"],
    ] as const) {
      await c.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("offers nothing to a brand with no sources yet", async () => {
    expect([...(await offer())]).toEqual([]);
    expect(await offers()).toEqual([]);
  });

  it("offers what the brand's sources make, open and applied nowhere", async () => {
    await addConnection(A, brand, "shopify");
    const meta = await addConnection(A, brand, "meta-ads");
    expect(Object.fromEntries(await offer())).toEqual({ mer: "open", cost_per_order: "open" });
    const open = await offers();
    expect(open.map((o) => [o.blend.key, o.templateKey, o.origin, o.status])).toEqual([
      ["cost_per_order", "cost-per-order", "setup", "open"],
      ["mer", "mer", "setup", "open"],
    ]);
    // Nothing is a blend until a person accepts it.
    expect(await inA((tx) => listBlends(tx, brand))).toEqual([]);

    // Out of reports, Meta is no part of anything new.
    await inA((tx) =>
      tx.update(connections).set({ inReports: false }).where(eq(connections.id, meta)),
    );
    expect(Object.fromEntries(await offer())).toEqual({});
    await inA((tx) =>
      tx.update(connections).set({ inReports: true }).where(eq(connections.id, meta)),
    );
  });

  it("keeps a decline until the brand gains a source the template reads", async () => {
    const [cpo] = (await offers()).filter((o) => o.blend.key === "cost_per_order");
    await inA((tx) => declineBlendOffer(tx, cpo?.id ?? "", userA));
    expect((await offer()).get("cost_per_order")).toBe("declined");

    // Google Ads is a new source: total ad spend is offered, and cost per order opens again.
    await addConnection(A, brand, "google-ads");
    expect(Object.fromEntries(await offer())).toEqual({
      total_ad_spend: "open",
      mer: "open",
      cost_per_order: "open",
    });
    const again = (await offers()).find((o) => o.blend.key === "cost_per_order");
    expect(again?.blend.definition).toEqual({
      kind: "ratio",
      numerator: ["spend@google-ads", "spend@meta-ads"],
      denominator: ["orders@shopify"],
      multiplier: 1,
    });
  });

  it("leaves an accepted offer, and a key the brand already has, as they are", async () => {
    const mer = (await offers()).find((o) => o.blend.key === "mer");
    const blendId = await inA((tx) => acceptBlendOffer(tx, mer?.id ?? "", userA, checkBlend));
    const made = await inA((tx) => listBlends(tx, brand));
    expect(made.map((b) => [b.id, b.key, b.templateKey, b.createdBy])).toEqual([
      [blendId, "mer", "mer", userA],
    ]);
    // The brand has a blend of its key now, so it isn't offered again, and stays accepted.
    expect((await offer()).has("mer")).toBe(false);
    expect((await offers()).find((o) => o.blend.key === "mer")?.status).toBe("accepted");

    // The team's own blend of a template's key: the template isn't offered over it.
    const brand2 = randomUUID();
    await inA((tx) =>
      tx.insert(brands).values({
        workspaceId: A,
        id: brand2,
        name: "second",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      }),
    );
    await addConnection(A, brand2, "google-ads");
    await addConnection(A, brand2, "meta-ads");
    await inA((tx) =>
      createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brand2,
          userId: userA,
          blend: {
            key: "total_ad_spend",
            label: "Our spend",
            direction: "neutral",
            definition: { kind: "sum", parts: ["spend@meta-ads"] },
          },
        },
        checkBlend,
      ),
    );
    expect([...(await offer(A, brand2))]).toEqual([]);
  });

  it("never reads or offers across workspaces", async () => {
    await addConnection(B, brandB, "google-ads");
    await addConnection(B, brandB, "meta-ads");
    // From A, B's brand has no sources A can see, so nothing is offered or written.
    expect([...(await offer(A, brandB))]).toEqual([]);
    expect(await inA((tx) => listBlendOffers(tx, brandB))).toEqual([]);
    // In B, its own offer; A's offers stay A's.
    expect(Object.fromEntries(await offer(B, brandB))).toEqual({ total_ad_spend: "open" });
    expect((await c.tenant.withWorkspace(B, (tx) => listBlendOffers(tx, brand))).length).toBe(0);
  });
});
