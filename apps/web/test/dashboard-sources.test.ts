// A brand's Dashboard with sourced metrics on (ADR 0042): made from the brand's sources, a tile per
// source where it has several, and while nobody has edited it, following the sources it gains and
// the ready-made blends the team accepts. An edited one is the team's and stays. The Overview's
// offer card reads the brand's open offers, none of another workspace's.
import { randomUUID } from "node:crypto";
import {
  acceptBlendOffer,
  brands,
  connect,
  connections,
  getPublishedReport,
  getReport,
  listBlendOffers,
  listReports,
  memberships,
  saveReport,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkBlend, offerReadyMadeBlends } from "@backcast/semantic";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadOffers } from "../lib/blends-data.ts";
import { loadDashboard } from "../lib/dashboard.ts";

const NOW = new Date("2026-12-15T17:00:00Z");
const A = randomUUID();
const B = randomUUID();
const growing = randomUUID();
const edited = randomUUID();
const other = randomUUID();
const user = randomUUID();
const days = { from: "2026-11-01", to: "2026-11-30" };

describe.runIf(adminUrl)("the Dashboard from a brand's sources", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const flag = process.env.BACKCAST_SOURCED_METRICS;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const load = (ws: string, brandId: string) =>
    inWs(ws, (tx) =>
      loadDashboard(tx, {
        brandId,
        userId: user,
        make: true,
        now: NOW,
        tabId: undefined,
        picks: undefined,
        reader: "shared",
      }),
    );
  const addSource = (ws: string, brandId: string, provider: string) =>
    inWs(ws, (tx) =>
      tx.insert(connections).values({
        workspaceId: ws,
        id: randomUUID(),
        brandId,
        provider,
        externalAccountId: `${provider}-${brandId}`,
        name: provider,
      }),
    );
  const stored = (ws: string, brandId: string) =>
    inWs(ws, async (tx) => {
      const found = (await listReports(tx, brandId)).find((r) => r.dashboard);
      if (!found) throw new Error("no Dashboard");
      return {
        draft: await getReport(tx, brandId, found.id),
        published: await getPublishedReport(tx, brandId, found.id),
      };
    });
  const numbers = async (ws: string, brandId: string) => {
    const shown = await load(ws, brandId);
    if (!shown?.ok) throw new Error("the Dashboard didn't load");
    return shown.definition.tabs[0]?.modules.flatMap((m) =>
      m.ok && m.module.type === "kpis" ? [[m.module.title ?? "", m.module.metrics]] : [],
    );
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_dashboard_sources");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug, ids] of [
      [A, "src-a", [growing, edited]],
      [B, "src-b", [other]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        for (const id of ids) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "b",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
            businessType: "online_store",
          });
        }
      });
    }
    for (const id of [growing, edited]) {
      await addSource(A, id, "shopify");
      await addSource(A, id, "meta-ads");
    }
    await addSource(B, other, "shopify");
    await addSource(B, other, "meta-ads");
    await addSource(B, other, "google-ads");
  }, 120_000);

  beforeEach(() => {
    process.env.BACKCAST_SOURCED_METRICS = "on";
  });

  afterEach(() => {
    if (flag === undefined) delete process.env.BACKCAST_SOURCED_METRICS;
    else process.env.BACKCAST_SOURCED_METRICS = flag;
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("is made from the brand's sources, and follows a source it gains while unedited", async () => {
    expect(await numbers(A, growing)).toEqual([
      [
        "",
        [
          "revenue@shopify",
          "orders@shopify",
          "aov@shopify",
          "sessions@ga4",
          "spend@meta-ads",
          "ctr@meta-ads",
        ],
      ],
    ]);
    // A second ad platform: spend and CTR become a tile each per platform, and nothing adds them.
    await addSource(A, growing, "google-ads");
    expect(await numbers(A, growing)).toEqual([
      ["", ["revenue@shopify", "orders@shopify", "aov@shopify", "sessions@ga4"]],
      ["Google Ads", ["spend@google-ads", "ctr@google-ads"]],
      ["Meta Ads", ["spend@meta-ads", "ctr@meta-ads"]],
    ]);
    const { draft, published } = await stored(A, growing);
    expect(published?.version).toBe(2);
    expect(JSON.stringify(draft?.definition)).toBe(JSON.stringify(published?.definition));
    // Loaded again with nothing new, it stays as it is.
    await load(A, growing);
    expect((await stored(A, growing)).published?.version).toBe(2);
  });

  it("shows a ready-made blend once the team accepts it, offered on the Overview until then", async () => {
    await inWs(A, (tx) =>
      offerReadyMadeBlends(tx, { workspaceId: A, brandId: growing, origin: "setup" }),
    );
    const offers = await inWs(A, (tx) =>
      loadOffers(tx, growing, days, { now: NOW, formatTime: (d) => d.toISOString() }),
    );
    expect(offers.map((o) => o.key).sort()).toEqual(["cost_per_order", "mer", "total_ad_spend"]);
    expect(offers.find((o) => o.key === "total_ad_spend")?.parts).toMatchObject([
      { key: "spend@google-ads", label: "Spend · Google Ads", value: null },
      { key: "spend@meta-ads", label: "Spend · Meta Ads", value: null },
    ]);
    // Offered only: the Dashboard has none of them yet.
    expect(JSON.stringify(await numbers(A, growing))).not.toContain("blend.");
    // Another workspace sees none of this brand's offers.
    expect(
      await inWs(B, (tx) =>
        loadOffers(tx, growing, days, { now: NOW, formatTime: (d) => d.toISOString() }),
      ),
    ).toEqual([]);

    await inWs(A, async (tx) => {
      const open = await listBlendOffers(tx, growing, "open");
      const spend = open.find((o) => o.blend.key === "total_ad_spend");
      await acceptBlendOffer(tx, spend?.id ?? "", user, checkBlend);
    });
    expect(await numbers(A, growing)).toEqual([
      [
        "",
        [
          "revenue@shopify",
          "orders@shopify",
          "aov@shopify",
          "sessions@ga4",
          "blend.total_ad_spend",
        ],
      ],
      ["Google Ads", ["ctr@google-ads"]],
      ["Meta Ads", ["ctr@meta-ads"]],
    ]);
  });

  it("leaves a Dashboard the team edited as it is", async () => {
    await load(A, edited);
    const { draft } = await stored(A, edited);
    if (!draft) throw new Error("no draft");
    const mine = {
      ...(draft.definition as { tabs: { modules: unknown[] }[] }),
      tabs: (draft.definition as { tabs: { id: string; modules: unknown[] }[] }).tabs.map((t) => ({
        ...t,
        modules: t.modules.slice(1),
      })),
    };
    await inWs(A, (tx) =>
      saveReport(tx, {
        brandId: edited,
        id: draft.id,
        name: draft.name,
        definition: mine,
        loadedAt: draft.updatedAt,
        userId: user,
      }),
    );
    await addSource(A, edited, "google-ads");
    await load(A, edited);
    const after = await stored(A, edited);
    expect(JSON.stringify(after.draft?.definition)).toBe(JSON.stringify(mine));
    expect(after.published?.version).toBe(1);
  });

  it("reads another workspace's brand as its own, and none of this one's", async () => {
    expect(await load(B, growing)).toBeNull();
    expect(await numbers(B, other)).toEqual([
      ["", ["revenue@shopify", "orders@shopify", "aov@shopify", "sessions@ga4"]],
      ["Google Ads", ["spend@google-ads", "ctr@google-ads"]],
      ["Meta Ads", ["spend@meta-ads", "ctr@meta-ads"]],
    ]);
  });
});
