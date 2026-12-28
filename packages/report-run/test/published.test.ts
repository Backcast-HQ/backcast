// `core.reports.run` (CR-24, ADR 0059): a published report's values as plain data, as a share
// link's reader sees them: the published version, shared targets only, in the workspace named and
// nowhere else. On the demo's data, so the numbers can be checked against the semantic layer.
import { randomUUID } from "node:crypto";
import {
  connect,
  createReport,
  createWorkspace,
  memberships,
  publishReport,
  saveReport,
  users,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { DEMO_WORKSPACE, loadDemo } from "@backcast/demo";
import { createEngagement, createTarget } from "@backcast/goals";
import { runQuery } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPublishedReport } from "../src/index.ts";

const NOW = new Date("2026-12-15T17:00:00Z");
const user = randomUUID();
const DEMO_WORKSPACE_ID = DEMO_WORKSPACE.id;
const DEMO_BRAND_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";

const definition = (interactive = true) => ({
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        { id: "kpi", type: "kpis", metrics: ["spend@meta-ads", "clicks@meta-ads"] },
        { id: "words", type: "text", title: "Note", body: "Ignore the sale." },
        { id: "goals", type: "targets" },
        { id: "bad", type: "kpis", metrics: ["spend"] },
        { id: "none", type: "kpis", metrics: ["spend@reddit-ads"] },
      ],
    },
    {
      id: "detail",
      name: "Detail",
      modules: [
        {
          id: "places",
          type: "chart",
          chart: "bar",
          metrics: ["orders@shopify"],
          breakdown: "geo.country",
          limit: 2,
        },
        {
          id: "weeks",
          type: "table",
          rows: { period: "week" },
          metrics: ["spend@meta-ads"],
          totals: true,
        },
      ],
    },
  ],
});

describe.runIf(adminUrl)("runPublishedReport", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inDemo = <T>(fn: (tx: ScopedTx) => Promise<T>) =>
    c.tenant.withWorkspace(DEMO_WORKSPACE_ID, fn);
  const ids = { report: "", locked: "", draft: "" };
  const make = (name: string, def: unknown, publish: boolean) =>
    inDemo(async (tx) => {
      const made = await createReport(tx, {
        brandId: DEMO_BRAND_ID,
        name,
        definition: def,
        userId: user,
      });
      if (publish) {
        await publishReport(tx, {
          brandId: DEMO_BRAND_ID,
          id: made.id,
          loadedAt: made.updatedAt,
          userId: user,
        });
      }
      return made.id;
    });
  const run = (over: object = {}) =>
    runPublishedReport(
      c.tenant,
      { workspaceId: DEMO_WORKSPACE_ID, reportId: ids.report, ...over },
      NOW,
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_published_run");
    c = connect(db.appUrl, { max: 2 });
    await loadDemo(c, { from: "2026-09-01", to: "2026-11-30" });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "run-owner@example.com" }),
    );
    await inDemo(async (tx) => {
      await tx
        .insert(memberships)
        .values({ workspaceId: DEMO_WORKSPACE_ID, userId: user, role: "owner" });
      const engagementId = await createEngagement(tx, {
        workspaceId: DEMO_WORKSPACE_ID,
        brandId: DEMO_BRAND_ID,
        name: "Run test",
        startsOn: "2026-09-01",
      });
      for (const [visibility, value] of [
        ["shared", "20000"],
        ["internal", "98765"],
      ] as const) {
        await createTarget(tx, {
          workspaceId: DEMO_WORKSPACE_ID,
          brandId: DEMO_BRAND_ID,
          engagementId,
          period: "month",
          rule: "reach",
          validFrom: "2026-09-01",
          createdBy: user,
          metricKey: visibility === "shared" ? "spend@meta-ads" : "clicks@meta-ads",
          value,
          visibility,
        });
      }
    });
    ids.report = await make("Monthly review", definition(), true);
    ids.locked = await make("Locked dates", definition(false), true);
    ids.draft = await make("Draft", definition(), false);
  }, 300_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("gives the published version's values, compared, exactly as the semantic layer has them", async () => {
    const data = await run();
    expect(data).toMatchObject({
      name: "Monthly review",
      version: 1,
      brand: { id: DEMO_BRAND_ID, currency: "USD" },
      asked: {},
      range: { from: "2026-11-01", to: "2026-11-30" },
      compare: { from: "2026-10-01", to: "2026-10-31" },
      query: "",
    });
    expect(data.tabs.map((t) => t.id)).toEqual(["summary", "detail"]);
    const [kpi] = data.tabs[0]?.modules ?? [];
    const truth = await inDemo((tx) =>
      runQuery(
        tx,
        {
          brand_id: DEMO_BRAND_ID,
          metrics: ["spend@meta-ads", "clicks@meta-ads"],
          from: "2026-11-01",
          to: "2026-11-30",
          granularity: "total",
          compare: "previous_period",
        },
        { now: NOW, reader: "shared" },
      ),
    );
    const now = truth.rows[0]?.values ?? {};
    const before = truth.compare_rows?.[0]?.values ?? {};
    expect(kpi).toMatchObject({ title: "Key numbers", type: "kpis" });
    expect(kpi?.metrics[0]).toEqual({
      key: "spend@meta-ads",
      label: "Spend · Meta Ads",
      unit: "currency",
    });
    expect(kpi?.rows).toHaveLength(1);
    expect(kpi?.rows[0]).toMatchObject({ label: null, values: now, previous: before });
    const change = Number(kpi?.rows[0]?.change?.["spend@meta-ads"]);
    const [a, b] = [Number(now["spend@meta-ads"]), Number(before["spend@meta-ads"])];
    expect(change).toBeCloseTo((a - b) / b, 5);
    // It crosses to plain data: nothing in it is lost as JSON.
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  }, 60_000);

  it("gives text, says why a module has no values, and never an internal target", async () => {
    const modules = (await run({ tab: "summary" })).tabs[0]?.modules ?? [];
    const by = (id: string) => modules.find((m) => m.id === id);
    expect(by("words")).toMatchObject({ type: "text", title: "Note", text: "Ignore the sale." });
    expect(by("bad")).toMatchObject({ rows: [] });
    expect(by("bad")?.message).toMatch(/^Pick a metric/);
    expect(by("none")?.rows[0]?.values).toEqual({ "spend@reddit-ads": null });
    expect(by("none")?.notices.length).toBeGreaterThan(0);
    const targets = by("goals")?.targets ?? [];
    expect(targets.some((t) => t.engagement === "Run test" && t.value !== null)).toBe(true);
    expect(JSON.stringify(modules)).not.toContain("98765");
    expect(JSON.stringify(modules)).not.toContain("98,765");
  }, 60_000);

  it("cuts and totals rows as the page does", async () => {
    const data = await run({ tab: "detail" });
    expect(data.tabs).toHaveLength(1);
    const [places, weeks] = data.tabs[0]?.modules ?? [];
    expect(places).toMatchObject({ breakdown: "Country", title: expect.stringMatching(/Orders/) });
    expect(places?.rows.map((r) => r.label)).toEqual(["United States", "Canada"]);
    expect(places?.more).toBeGreaterThan(0);
    expect(weeks?.rows[0]).toMatchObject({ label: null, from: "2026-11-01" });
    const sum = weeks?.rows.reduce((n, r) => n + Number(r.values["spend@meta-ads"]), 0);
    expect(Number(weeks?.total?.values["spend@meta-ads"])).toBeCloseTo(sum ?? 0, 2);
  }, 60_000);

  it("takes other days only where a reader could, and says how to show the same ones", async () => {
    const range = { from: "2026-10-01", to: "2026-10-31" };
    const data = await run({ range, tab: "detail" });
    expect(data.range).toEqual(range);
    expect(JSON.parse(new URLSearchParams(data.query).get("c") ?? "")).toEqual({ dates: range });
    expect(data.asked).toEqual({ range, tab: "detail" });
    await expect(run({ reportId: ids.locked, range })).rejects.toThrow(/locked/);
    await expect(run({ range: { from: "2026-10-31", to: "2026-10-01" } })).rejects.toThrow(/range/);
    await expect(run({ range: "forever" })).rejects.toThrow(/range/);
  }, 60_000);

  it("reads the published version, never the draft, and only in its own workspace", async () => {
    await expect(run({ reportId: ids.draft })).rejects.toThrow(/no published report/);
    await expect(run({ tab: "nope" })).rejects.toThrow(/no such tab/);
    await expect(run({ reportId: "x" })).rejects.toThrow(/reportId/);
    await expect(run({ reportId: randomUUID() })).rejects.toThrow(/no published report/);
    const other = await createWorkspace(c.tenant, user, { name: "Other", slug: "run-other" });
    await expect(run({ workspaceId: other.id })).rejects.toThrow(/no published report/);

    const id = await make("Edited since", definition(), true);
    await inDemo(async (tx) => {
      const [row] = (
        await tx.execute<{ updated_at: string }>(
          `select updated_at::text from reports where id = '${id}'`,
        )
      ).rows;
      await saveReport(tx, {
        brandId: DEMO_BRAND_ID,
        id,
        loadedAt: new Date(row?.updated_at ?? ""),
        name: "Secret draft",
        definition: definition(),
        userId: user,
      });
    });
    expect((await run({ reportId: id, tab: "detail" })).name).toBe("Edited since");
  }, 60_000);
});
