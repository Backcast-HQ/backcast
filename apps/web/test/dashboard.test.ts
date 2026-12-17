// A brand's Dashboard as its Overview loads it: made from the starter for the brand's type and
// published the first time, the same one after that, shown unsaved while the workspace is
// read-only, and never for a brand in another workspace. After a change of type, one nobody edited
// follows the new type, an edited one waits for the person to choose, and a reset publishes.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  getPublishedReport,
  getReport,
  listReports,
  memberships,
  publishReport,
  saveReport,
  updateBrand,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkDefinition, DASHBOARD_KEY, type ReportDefinition } from "@backcast/reporting";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DASHBOARD_NAME,
  dashboardAfterTypeChange,
  loadDashboard,
  resetDashboard,
} from "../lib/dashboard.ts";

const NOW = new Date("2026-12-15T17:00:00Z");
const A = randomUUID();
const B = randomUUID();
const store = randomUUID();
const leads = randomUUID();
const other = randomUUID();
const typed = randomUUID();
const edited = randomUUID();
const user = randomUUID();

describe.runIf(adminUrl)("loadDashboard", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const load = (ws: string, brandId: string, make = true) =>
    inWs(ws, (tx) =>
      loadDashboard(tx, {
        brandId,
        userId: user,
        make,
        now: NOW,
        tabId: undefined,
        picks: undefined,
        reader: "shared",
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_dashboard");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug, ids] of [
      [A, "dash-a", [store, leads, typed, edited]],
      [B, "dash-b", [other]],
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
            businessType: id === leads ? "lead_generation" : "online_store",
          });
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("shows the starter unsaved while the workspace is read-only", async () => {
    const shown = await load(A, store, false);
    expect(shown).toMatchObject({ ok: true, report: null });
    expect(await inWs(A, (tx) => listReports(tx, store))).toEqual([]);
  });

  it("makes the brand's Dashboard once, published, from its type's starter", async () => {
    const first = await load(A, store);
    const again = await load(A, store);
    if (!first?.ok || !again?.ok) throw new Error("the Dashboard didn't load");
    expect(first.report).toMatchObject({ name: DASHBOARD_NAME, version: 1 });
    expect(again.report?.id).toBe(first.report?.id);
    // A brand with no sources yet: only what one source alone answers keeps its place (ADR 0042).
    expect(first.run.tab.modules.map((m) => (m.ok ? m.module.type : m.problems))).toEqual([
      "kpis",
      "chart",
      "targets",
    ]);
    const listed = await inWs(A, (tx) => listReports(tx, store));
    expect(listed).toMatchObject([{ dashboard: true, templateKey: DASHBOARD_KEY }]);

    // Read-only, a brand that has its Dashboard still shows it, not the starter.
    const readOnly = await load(A, store, false);
    expect(readOnly?.report?.id).toBe(first.report?.id);

    const lead = await load(A, leads);
    if (!lead?.ok) throw new Error("the Dashboard didn't load");
    expect(lead.definition.tabs[0]?.modules[1]).toMatchObject({
      module: { metrics: ["leads@ga4"] },
    });
  });

  it("finds nothing for a brand in another workspace, and makes nothing there", async () => {
    expect(await load(B, store)).toBeNull();
    expect(await inWs(A, (tx) => listReports(tx, other))).toEqual([]);
    expect(await inWs(B, (tx) => listReports(tx, store))).toEqual([]);
  });
  describe("after a change of type", () => {
    const retype = (ws: string, brandId: string) =>
      inWs(ws, async (tx) => {
        await updateBrand(tx, brandId, { businessType: "both" });
        return dashboardAfterTypeChange(tx, { brandId, from: "online_store", userId: user });
      });
    const dashboardOf = async (ws: string, brandId: string) =>
      inWs(ws, async (tx) => {
        const found = (await listReports(tx, brandId)).find((r) => r.dashboard);
        if (!found) throw new Error("no Dashboard");
        return {
          draft: await getReport(tx, brandId, found.id),
          published: await getPublishedReport(tx, brandId, found.id),
        };
      });
    const defOf = (stored: unknown): ReportDefinition => {
      const checked = checkDefinition(stored);
      if (!checked.ok) throw new Error("not a report definition");
      return checked.definition;
    };
    // The first tab's first module: the key numbers, which name leads only for a type with leads.
    const metricsOf = (stored: unknown) => JSON.stringify(defOf(stored).tabs[0]?.modules[0]);

    it("does nothing for a brand with no Dashboard yet", async () => {
      expect(await retype(A, other)).toBe("none");
      // `other` is in B: as seen from A it has no Dashboard, and nothing is made.
      expect(await inWs(B, (tx) => listReports(tx, other))).toEqual([]);
    });

    it("resets a Dashboard nobody edited to the new type's starter, published", async () => {
      await load(A, typed);
      expect(await retype(A, typed)).toBe("reset");
      const { draft, published } = await dashboardOf(A, typed);
      expect(published?.version).toBe(2);
      expect(metricsOf(published?.definition)).toContain("leads");
      expect(metricsOf(draft?.definition)).toBe(metricsOf(published?.definition));
    });

    it("leaves an edited Dashboard alone and asks; a reset then publishes the starter", async () => {
      await load(A, edited);
      const { draft } = await dashboardOf(A, edited);
      if (!draft) throw new Error("no draft");
      const shown = defOf(draft.definition);
      const lessened = {
        ...shown,
        tabs: shown.tabs.map((t) => ({ ...t, modules: t.modules.slice(1) })),
      };
      await inWs(A, (tx) =>
        saveReport(tx, {
          brandId: edited,
          id: draft.id,
          name: draft.name,
          definition: lessened,
          loadedAt: draft.updatedAt,
          userId: user,
        }),
      );
      expect(await retype(A, edited)).toBe("ask");
      const kept = await dashboardOf(A, edited);
      expect(kept.published?.version).toBe(1);
      expect(metricsOf(kept.draft?.definition)).toBe(metricsOf(lessened));

      expect(await inWs(A, (tx) => resetDashboard(tx, { brandId: edited, userId: user }))).toBe(
        true,
      );
      const reset = await dashboardOf(A, edited);
      expect(reset.published?.version).toBe(2);
      expect(metricsOf(reset.published?.definition)).toContain("leads");
    });

    it("refuses a reset for a Dashboard saved after the choice was shown", async () => {
      const { draft } = await dashboardOf(A, edited);
      if (!draft) throw new Error("no draft");
      const stale = new Date(draft.updatedAt.getTime() - 60_000);
      expect(
        await inWs(A, (tx) =>
          resetDashboard(tx, { brandId: edited, userId: user, loadedAt: stale }),
        ),
      ).toBe(false);
      expect((await dashboardOf(A, edited)).published?.version).toBe(2);
    });

    it("asks when the draft is the starter but the published version was edited", async () => {
      const { draft } = await dashboardOf(A, typed);
      if (!draft) throw new Error("no draft");
      const shown = defOf(draft.definition);
      const lessened = {
        ...shown,
        tabs: shown.tabs.map((t) => ({ ...t, modules: t.modules.slice(1) })),
      };
      await inWs(A, async (tx) => {
        const saved = await saveReport(tx, {
          brandId: typed,
          id: draft.id,
          name: draft.name,
          definition: lessened,
          loadedAt: draft.updatedAt,
          userId: user,
        });
        if (!saved) throw new Error("not saved");
        await publishReport(tx, {
          brandId: typed,
          id: draft.id,
          loadedAt: saved.updatedAt,
          userId: user,
        });
        // The draft goes back to the starter for both, unpublished.
        const current = await getReport(tx, typed, draft.id);
        if (!current) throw new Error("no draft");
        await saveReport(tx, {
          brandId: typed,
          id: draft.id,
          name: draft.name,
          definition: shown,
          loadedAt: current.updatedAt,
          userId: user,
        });
      });
      expect(
        await inWs(A, async (tx) => {
          await updateBrand(tx, typed, { businessType: "online_store" });
          return dashboardAfterTypeChange(tx, { brandId: typed, from: "both", userId: user });
        }),
      ).toBe("ask");
    });

    it("can't reset or retype a Dashboard in another workspace", async () => {
      expect(await inWs(B, (tx) => resetDashboard(tx, { brandId: edited, userId: user }))).toBe(
        false,
      );
      expect(
        await inWs(B, (tx) =>
          dashboardAfterTypeChange(tx, { brandId: typed, from: "both", userId: user }),
        ),
      ).toBe("none");
      expect((await dashboardOf(A, edited)).published?.version).toBe(2);
    });
  });
});
