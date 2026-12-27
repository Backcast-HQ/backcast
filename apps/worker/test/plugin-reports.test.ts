// A plugin in the worker lists and runs published reports (CR-24, ADR 0059), as one in the web app
// does. What a run holds is tested in packages/report-run; here, that it works in this process.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createReport,
  memberships,
  publishReport,
  users,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workerReports } from "../src/plugin-reports.ts";

describe.runIf(adminUrl)("a plugin's reports in the worker", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const W = randomUUID();
  const brand = randomUUID();
  const user = randomUUID();
  let reportId = "";

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_plugin_reports");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "worker-reports@example.com" }),
    );
    reportId = await c.tenant.withWorkspace(W, async (tx) => {
      await tx.insert(workspaces).values({ id: W, name: "w", slug: "worker-reports" });
      await tx.insert(brands).values({
        workspaceId: W,
        id: brand,
        name: "Harbor Tea",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(memberships).values({ workspaceId: W, userId: user, role: "owner" });
      const made = await createReport(tx, {
        brandId: brand,
        name: "Monthly",
        definition: {
          version: 1,
          controls: [
            { id: "range", type: "date_range", default: "last_month", interactive: true },
            { id: "compare", type: "compare", default: "none", interactive: true },
          ],
          tabs: [
            {
              id: "t",
              name: "Summary",
              modules: [
                { id: "a", type: "text", body: "Hello." },
                { id: "b", type: "kpis", metrics: ["spend@meta-ads"] },
              ],
            },
          ],
        },
        userId: user,
      });
      await publishReport(tx, {
        brandId: brand,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: user,
      });
      return made.id;
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists them, and runs one", async () => {
    const reports = workerReports(c.tenant, "@example/host", async () => null);
    expect(await reports.published?.(W)).toMatchObject([{ reportId, brandName: "Harbor Tea" }]);
    const run = await reports.run?.({ workspaceId: W, reportId });
    expect(run?.tabs[0]?.modules).toMatchObject([
      { type: "text", text: "Hello." },
      // Nothing synced: no value, and never zero.
      { type: "kpis", rows: [{ values: { "spend@meta-ads": null } }] },
    ]);
  });
});
