// A plugin in the worker lists and runs published reports (CR-24, ADR 0059), as one in the web app
// does, and gets a summary of one (CR-26). What each holds is tested in packages/report-run; here,
// that they work in this process.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createReport,
  envMasterKeyring,
  memberships,
  publishReport,
  saveAiSettings,
  users,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workerAi, workerReports } from "../src/plugin-reports.ts";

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

  it("gets a checked draft of a summary, once the workspace has AI", async () => {
    const vault = new Vault(
      envMasterKeyring({
        NODE_ENV: "test",
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      }),
    );
    const run = await workerReports(c.tenant, "@example/host", async () => null).run?.({
      workspaceId: W,
      reportId,
    });
    if (!run) throw new Error("no run");
    const model = () =>
      new MockLanguageModelV4({
        doGenerate: async () =>
          ({
            content: [{ type: "text", text: "Spend was $42." }],
            finishReason: { unified: "stop", raw: undefined },
            usage: {
              inputTokens: { total: 9, noCache: 9, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 3, text: 3, reasoning: undefined },
            },
            warnings: [],
          }) as never,
      });
    const ai = workerAi({ tenant: c.tenant, vault, model }, "@example/host");
    const request = { workspaceId: W, brandId: brand, data: run };
    expect(await ai.summarize(request)).toEqual({ outcome: "off" });
    await c.tenant.withWorkspace(W, (tx) =>
      saveAiSettings(tx, vault, W, {
        provider: "openai_compatible",
        model: "m",
        baseUrl: "https://models.example.com/v1",
        key: "none",
        monthlyTokenLimit: null,
        updatedBy: user,
      }),
    );
    expect(await ai.summarize(request)).toMatchObject({
      outcome: "written",
      draft: true,
      untraced: [{ text: "$42" }],
      tokens: { input: 9, output: 3 },
    });
  });
});
