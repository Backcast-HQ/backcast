// Opening a share link (ADR 0020). A link is a reader outside the team: an internal target must
// never come back through one, whatever its stored controls say, while the team's own view of the
// same month shows it.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createReport,
  createShareLink,
  envMasterKeyring,
  listShareLinks,
  memberships,
  publishReport,
  revokeShareLink,
  saveReport,
  systemDatabase,
  users,
  Vault,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget } from "@backcast/goals";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadReport } from "../lib/report-data.ts";
import { loadSharedView, openShareLink, type SharedData } from "../lib/shared-view.ts";

const W = randomUUID();
const other = randomUUID();
const brand = randomUUID();
const user = randomUUID();
const NOW = new Date("2026-12-15T17:00:00Z");

const targetIds = (data: SharedData | undefined) =>
  data?.kind === "brand_report"
    ? data.report.engagements.flatMap((e) => e.targets.map((t) => t.id))
    : [];

describe.runIf(adminUrl)("openShareLink", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  const vault = new Vault(
    envMasterKeyring({ NODE_ENV: "test", BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
  );
  const inW = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(W, fn);
  const deps = () => ({ db: c, system });
  const ids = { shared: "", internal: "" };
  const link = (controls: Record<string, unknown> = { month: "latest" }) =>
    inW((tx) =>
      createShareLink(
        tx,
        vault,
        W,
        { brandId: brand, view: { kind: "brand_report", id: brand, controls } },
        new Date("2026-12-01T00:00:00Z"),
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_shared_view");
    c = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "share-owner@example.com" }),
    );
    await c.tenant.withWorkspace(other, (tx) =>
      tx.insert(workspaces).values({ id: other, name: "o", slug: "share-o" }),
    );
    await inW(async (tx) => {
      await tx.insert(workspaces).values({ id: W, name: "w", slug: "share-w" });
      await tx.insert(brands).values({
        workspaceId: W,
        id: brand,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(memberships).values({ workspaceId: W, userId: user, role: "owner" });
      const engagement = await createEngagement(tx, {
        workspaceId: W,
        brandId: brand,
        name: "Always on",
        startsOn: "2026-09-01",
      });
      const target = {
        workspaceId: W,
        brandId: brand,
        engagementId: engagement,
        period: "month" as const,
        rule: "reach" as const,
        validFrom: "2026-09-01",
        createdBy: user,
      };
      ids.shared = await createTarget(tx, {
        ...target,
        metricKey: "revenue",
        value: "20000",
        visibility: "shared",
      });
      ids.internal = await createTarget(tx, {
        ...target,
        metricKey: "orders",
        value: "400",
        visibility: "internal",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await c?.close();
    await db?.drop();
  });

  it("never shows an internal target through a link, though the team sees it", async () => {
    // The team's own view of November, internal targets on: both are there.
    const team = await inW((tx) =>
      loadReport(tx, brand, { month: "2026-11", internal: true }, NOW),
    );
    const teamIds = team?.engagements.flatMap((e) => e.targets.map((t) => t.id)) ?? [];
    expect(teamIds).toEqual(expect.arrayContaining([ids.shared, ids.internal]));

    const { token } = await link();
    const opened = await openShareLink(deps(), token, NOW);
    expect(opened?.data.kind).toBe("brand_report");
    expect(opened?.data.kind === "brand_report" && opened.data.view).toEqual({
      month: "2026-11",
      internal: false,
    });
    expect(targetIds(opened?.data)).toContain(ids.shared);
    expect(targetIds(opened?.data)).not.toContain(ids.internal);
  });

  it("doesn't open a link whose stored controls ask for internal targets", async () => {
    const { token, linkId } = await link();
    // Written straight to the table, as no app path can.
    await admin.query(
      `update share_links set controls = '{"month": "latest", "internal": true}' where link_id = $1`,
      [linkId],
    );
    expect(await openShareLink(deps(), token, NOW)).toBeNull();
  });

  it("lets a reader pick another complete month, never internal targets", async () => {
    const { token } = await link();
    // Parameters outside the view's interactive controls are ignored.
    const opened = await openShareLink(deps(), token, NOW, {
      month: "2026-10",
      internal: "1",
      reader: "internal",
    });
    expect(opened?.data.kind === "brand_report" && opened.data.view).toEqual({
      month: "2026-10",
      internal: false,
    });
    expect(targetIds(opened?.data)).toContain(ids.shared);
    expect(targetIds(opened?.data)).not.toContain(ids.internal);
    // A month that hasn't finished, or one the team's page doesn't offer, keeps the saved one.
    for (const month of ["2026-12", "2024-01"]) {
      const kept = await openShareLink(deps(), token, NOW, { month });
      expect(kept?.data.kind === "brand_report" && kept.data.view.month, month).toBe("2026-11");
    }
  });

  it("opens a fixed month, but not one that hasn't finished", async () => {
    const october = await link({ month: "2026-10" });
    const opened = await openShareLink(deps(), october.token, NOW);
    expect(opened?.data.kind === "brand_report" && opened.data.view.month).toBe("2026-10");
    const december = await link({ month: "2026-12" });
    expect(await openShareLink(deps(), december.token, NOW)).toBeNull();
  });

  it("stops a revoked link on the next request, and counts each view", async () => {
    const { token, linkId } = await link();
    expect(await openShareLink(deps(), token, NOW)).not.toBeNull();
    expect(await openShareLink(deps(), token, NOW)).not.toBeNull();
    const [counted] = (await inW((tx) => listShareLinks(tx, W, brand))).filter(
      (l) => l.linkId === linkId,
    );
    expect(counted?.viewCount).toBe(2);
    await inW((tx) => revokeShareLink(tx, W, linkId));
    expect(await openShareLink(deps(), token, NOW)).toBeNull();
  });

  it("reads only the scope's own workspace", async () => {
    const { linkId } = await link();
    // A scope naming this brand but another workspace (forged: no link resolves to one) reads
    // under that workspace's RLS, finds no brand, and counts nothing on the real link.
    const forged = {
      workspaceId: other,
      workspaceSlug: "other",
      linkId,
      brandId: brand,
      view: { kind: "brand_report" as const, brandId: brand, controls: { month: "latest" } },
    };
    expect(await loadSharedView(deps(), forged, NOW)).toBeNull();
    const [row] = (await inW((tx) => listShareLinks(tx, W, brand))).filter(
      (l) => l.linkId === linkId,
    );
    expect(row?.viewCount).toBe(0);
  });

  it("opens on a custom domain only for that domain's workspace", async () => {
    const { token, linkId } = await link();
    expect(await openShareLink(deps(), token, NOW, {}, other)).toBeNull();
    // Refused before it's read, so it isn't a view.
    const views = async () =>
      (await inW((tx) => listShareLinks(tx, W, brand))).find((l) => l.linkId === linkId)?.viewCount;
    expect(await views()).toBe(0);
    expect(await openShareLink(deps(), token, NOW, {}, W)).not.toBeNull();
    expect(await views()).toBe(1);
  });

  it("opens the brand's Overview with its saved controls", async () => {
    const { token } = await inW((tx) =>
      createShareLink(tx, vault, W, {
        brandId: brand,
        view: {
          kind: "brand_overview",
          id: brand,
          controls: { range: "last-28", compare: "previous_year", metric: null },
        },
      }),
    );
    const opened = await openShareLink(deps(), token, NOW);
    expect(opened?.data.kind).toBe("brand_overview");
    expect(opened?.data.kind === "brand_overview" && opened.data.overview.days).toEqual({
      from: "2026-11-17",
      to: "2026-12-14",
    });
    // A reader may change the interactive range and comparison; the locked metric stays as saved.
    const chosen = await openShareLink(deps(), token, NOW, {
      range: "last-7",
      compare: "none",
      metric: "orders",
    });
    expect(chosen?.data.kind === "brand_overview" && chosen.data.overview.days).toEqual({
      from: "2026-12-08",
      to: "2026-12-14",
    });
    expect(chosen?.data.kind === "brand_overview" && chosen.data.overview.totals.compare_rows).toBe(
      undefined,
    );
    // The saved metric is revenue, which reads Shopify (ADR 0042): the brand has no source of it,
    // and none of its other tiles has data either, so nothing is charted.
    expect(chosen?.data.kind === "brand_overview" && chosen.data.overview.tiles).toContain(
      "revenue@shopify",
    );
    expect(chosen?.data.kind === "brand_overview" && chosen.data.overview.charted).toBe(undefined);
  });

  describe("a saved report's link", () => {
    const definition = (title: string) => ({
      version: 1,
      controls: [
        { id: "dates", type: "date_range", default: "last_month", interactive: true },
        { id: "vs", type: "compare", default: "none", interactive: false },
      ],
      tabs: [
        { id: "one", name: title, modules: [{ id: "g", type: "targets" }] },
        { id: "two", name: "Second page", modules: [{ id: "t", type: "text", body: "Hi" }] },
      ],
    });
    const visibilities = (data: SharedData | undefined) => {
      const run = data?.kind === "saved_report" ? data.pages[0] : undefined;
      const goals = run?.modules[0];
      return goals?.kind === "ready"
        ? (goals.targets?.engagements.flatMap((e) => e.targets.map((t) => t.visibility)) ?? [])
        : [];
    };

    it("shows the latest published version, shared targets only, and every page", async () => {
      const made = await inW((tx) =>
        createReport(tx, {
          brandId: brand,
          userId: user,
          name: "Board pack",
          definition: definition("Goals"),
        }),
      );
      const published = await inW((tx) =>
        publishReport(tx, { brandId: brand, id: made.id, loadedAt: made.updatedAt, userId: user }),
      );
      const { token } = await inW((tx) =>
        createShareLink(tx, vault, W, {
          brandId: brand,
          view: { kind: "saved_report", id: made.id, controls: {} },
        }),
      );
      // A later draft, not published, never reaches the link.
      await inW((tx) =>
        saveReport(tx, {
          brandId: brand,
          id: made.id,
          loadedAt: published?.updatedAt ?? made.updatedAt,
          userId: user,
          name: "Draft name",
          definition: definition("Draft page"),
        }),
      );

      const opened = await openShareLink(deps(), token, NOW);
      expect(opened?.data.kind).toBe("saved_report");
      const data = opened?.data.kind === "saved_report" ? opened.data : undefined;
      expect(data?.report).toMatchObject({ id: made.id, name: "Board pack", version: 1 });
      expect(data?.all).toBe(false);
      expect(data?.pages.map((p) => p.tab.name)).toEqual(["Goals"]);
      expect(data?.pages[0].resolved.range.days).toEqual({ from: "2026-11-01", to: "2026-11-30" });
      expect(visibilities(opened?.data)).toEqual(["shared"]);

      // The reader picks a page and, where the report lets them, the dates.
      const second = await openShareLink(deps(), token, NOW, { tab: "two" });
      expect(second?.data.kind === "saved_report" && second.data.pages[0].tab.id).toBe("two");
      // Or every page in order, to read or print the whole report, shared targets only still.
      const every = await openShareLink(deps(), token, NOW, { pages: "all" });
      const all = every?.data.kind === "saved_report" ? every.data : undefined;
      expect(all?.all).toBe(true);
      expect(all?.pages.map((p) => p.tab.id)).toEqual(["one", "two"]);
      expect(visibilities(every?.data)).toEqual(["shared"]);
    });

    it("with every page, still shows only what the link already shares", async () => {
      const shared = await inW((tx) =>
        createReport(tx, {
          brandId: brand,
          userId: user,
          name: "Shared pack",
          definition: definition("Goals"),
        }),
      );
      const published = await inW((tx) =>
        publishReport(tx, {
          brandId: brand,
          id: shared.id,
          loadedAt: shared.updatedAt,
          userId: user,
        }),
      );
      // Another report on the same brand, never linked, with a page of its own.
      await inW((tx) =>
        createReport(tx, {
          brandId: brand,
          userId: user,
          name: "Team only",
          definition: {
            ...definition("Not linked"),
            tabs: [{ id: "private", name: "Not linked", modules: [{ id: "g", type: "targets" }] }],
          },
        }),
      );
      const { token } = await inW((tx) =>
        createShareLink(tx, vault, W, {
          brandId: brand,
          view: { kind: "saved_report", id: shared.id, controls: {} },
        }),
      );
      // A later draft with a page of its own, not published.
      await inW((tx) =>
        saveReport(tx, {
          brandId: brand,
          id: shared.id,
          loadedAt: published?.updatedAt ?? shared.updatedAt,
          userId: user,
          name: "Draft name",
          definition: {
            ...definition("Draft page"),
            tabs: [
              ...definition("Draft page").tabs,
              { id: "draft", name: "Draft only", modules: [{ id: "x", type: "text", body: "No" }] },
            ],
          },
        }),
      );

      // Asking for internal targets, or another report's page, changes nothing either.
      const every = await openShareLink(deps(), token, NOW, {
        pages: "all",
        internal: "1",
        report: "private",
      });
      const data = every?.data.kind === "saved_report" ? every.data : undefined;
      expect(data?.report).toMatchObject({ id: shared.id, name: "Shared pack", version: 1 });
      expect(data?.pages.map((p) => [p.tab.id, p.tab.name])).toEqual([
        ["one", "Goals"],
        ["two", "Second page"],
      ]);
      expect(visibilities(every?.data)).toEqual(["shared"]);
      expect(
        data?.pages.flatMap((p) =>
          p.modules.flatMap((m) =>
            m.kind === "ready" && m.targets
              ? m.targets.engagements.flatMap((e) => e.targets.map((t) => t.visibility))
              : [],
          ),
        ),
      ).toEqual(["shared"]);
    });

    it("stops opening once its report is deleted", async () => {
      const made = await inW((tx) =>
        createReport(tx, {
          brandId: brand,
          userId: user,
          name: "Gone",
          definition: definition("Goals"),
        }),
      );
      await inW((tx) =>
        publishReport(tx, { brandId: brand, id: made.id, loadedAt: made.updatedAt, userId: user }),
      );
      const { token } = await inW((tx) =>
        createShareLink(tx, vault, W, {
          brandId: brand,
          view: { kind: "saved_report", id: made.id, controls: {} },
        }),
      );
      await admin.query("delete from reports where id = $1", [made.id]);
      expect(await openShareLink(deps(), token, NOW)).toBeNull();
    });
  });
});
