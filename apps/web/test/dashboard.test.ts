// A brand's Dashboard as its Overview loads it: made from the starter for the brand's type and
// published the first time, the same one after that, shown unsaved while the workspace is
// read-only, and never for a brand in another workspace.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  listReports,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { DASHBOARD_KEY } from "@backcast/reporting";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DASHBOARD_NAME, loadDashboard } from "../lib/dashboard.ts";

const NOW = new Date("2026-12-15T17:00:00Z");
const A = randomUUID();
const B = randomUUID();
const store = randomUUID();
const leads = randomUUID();
const other = randomUUID();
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
      [A, "dash-a", [store, leads]],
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
    expect(first.run.tab.modules.map((m) => (m.ok ? m.module.type : m.problems))).toEqual([
      "kpis",
      "chart",
      "chart",
      "table",
      "targets",
    ]);
    const listed = await inWs(A, (tx) => listReports(tx, store));
    expect(listed).toMatchObject([{ dashboard: true, templateKey: DASHBOARD_KEY }]);

    // Read-only, a brand that has its Dashboard still shows it, not the starter.
    const readOnly = await load(A, store, false);
    expect(readOnly?.report?.id).toBe(first.report?.id);

    const lead = await load(A, leads);
    if (!lead?.ok) throw new Error("the Dashboard didn't load");
    expect(lead.definition.tabs[0]?.modules[1]).toMatchObject({ module: { metrics: ["leads"] } });
  });

  it("finds nothing for a brand in another workspace, and makes nothing there", async () => {
    expect(await load(B, store)).toBeNull();
    expect(await inWs(A, (tx) => listReports(tx, other))).toEqual([]);
    expect(await inWs(B, (tx) => listReports(tx, store))).toEqual([]);
  });
});
