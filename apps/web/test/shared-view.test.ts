// Opening a share link (ADR 0020). A link is a reader outside the team: an internal target must
// never come back through one, whatever its stored controls say, while the team's own view of the
// same month shows it.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createShareLink,
  envMasterKeyring,
  listShareLinks,
  memberships,
  revokeShareLink,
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
    expect(chosen?.data.kind === "brand_overview" && chosen.data.overview.charted).not.toBe(
      "orders",
    );
  });
});
