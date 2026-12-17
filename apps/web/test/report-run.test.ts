// A saved report's tab: every distinct request runs once, a refused request fails only the
// modules that asked for it, and what comes back is the reader's: a shared reader never gets
// internal targets, and another workspace gets nothing at all.
import { randomUUID } from "node:crypto";
import type { QueryRequest, QueryResponse } from "@backcast/core";
import {
  brands,
  connect,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget } from "@backcast/goals";
import { readDefinition, resolveControls, type ReadDefinition } from "@backcast/reporting";
import { QueryError } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerTab, pickTab, runReportPages, runReportTab } from "../lib/report-run.ts";

const TODAY = "2026-12-15";
const NOW = new Date("2026-12-15T17:00:00Z");

function definitionOf(raw: unknown): ReadDefinition {
  const read = readDefinition(raw);
  if (!read.ok) throw new Error(read.problems.join("; "));
  return read.definition;
}

const definition = definitionOf({
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        { id: "a", type: "kpis", metrics: ["revenue@shopify"], targets: true },
        // The same request as "a": run once.
        { id: "b", type: "kpis", metrics: ["revenue@shopify"], targets: true },
        {
          id: "c",
          type: "chart",
          chart: "bar",
          metrics: ["spend@google-ads"],
          breakdown: "channel",
        },
        { id: "d", type: "chart", chart: "line", metrics: ["unknown thing"] },
        { id: "e", type: "targets" },
        { id: "f", type: "text", body: "Hello" },
      ],
    },
    { id: "paid", name: "Paid", modules: [] },
  ],
});

const empty = (request: QueryRequest): QueryResponse => ({
  rows: [{ from: request.from, to: request.to, values: {} }],
  meta: { currency: "USD", time_zone: "UTC", complete_through: request.to, warnings: [] },
});

describe("pickTab", () => {
  it("opens the tab asked for, or the first", () => {
    expect(pickTab(definition, "paid").id).toBe("paid");
    expect(pickTab(definition, "nope").id).toBe("summary");
    expect(pickTab(definition, undefined).id).toBe("summary");
  });
});

describe("answerTab", () => {
  const ctx = {
    brandId: "00000000-0000-4000-8000-000000000001",
    today: TODAY,
    definition,
    resolved: resolveControls(definition.controls, {}, TODAY),
  };

  it("runs each distinct request once and keeps the modules in order", async () => {
    const asked: QueryRequest[] = [];
    const runs = await answerTab(pickTab(definition, undefined), ctx, async (r) => {
      asked.push(r);
      if (r.group_by === "channel")
        throw new QueryError("channel is not one of the brand's custom dimensions");
      return empty(r);
    });
    expect(runs.map((r) => (r.kind === "ready" ? r.module.id : r.id))).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
    // a and b ask the same, so it runs once; d's metric isn't a metric key, so it's shown as
    // broken and asks nothing.
    expect(asked.filter((r) => r.metrics[0] === "revenue@shopify")).toHaveLength(1);
    expect(runs[3]).toMatchObject({ kind: "broken", id: "d" });
    const c = runs.find((r) => r.kind === "ready" && r.module.id === "c");
    expect(c?.kind === "ready" && c.answers.main).toEqual({
      ok: false,
      message: "channel is not one of the brand's custom dimensions",
    });
    const a = runs.find((r) => r.kind === "ready" && r.module.id === "a");
    expect(a?.kind === "ready" && a.answers.main?.ok).toBe(true);
  });

  it("lets an unexpected error through", async () => {
    await expect(
      answerTab(pickTab(definition, undefined), ctx, () => Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
  });
});

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const user = randomUUID();

describe.runIf(adminUrl)("runReportTab", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const targetsDef = definitionOf({
    version: 1,
    controls: [
      { id: "dates", type: "date_range", default: "last_month", interactive: true },
      { id: "vs", type: "compare", default: "none", interactive: false },
    ],
    tabs: [
      {
        id: "t",
        name: "T",
        modules: [
          { id: "k", type: "kpis", metrics: ["revenue@shopify"], targets: true },
          { id: "g", type: "targets" },
        ],
      },
    ],
  });
  const run = (ws: string, reader: "internal" | "shared") =>
    inWs(ws, (tx) =>
      runReportTab(tx, {
        brandId: brand,
        definition: targetsDef,
        tabId: undefined,
        values: {},
        today: TODAY,
        now: NOW,
        reader,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_report_run");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug] of [
      [A, "run-a"],
      [B, "run-b"],
    ] as const) {
      await inWs(ws, (tx) => tx.insert(workspaces).values({ id: ws, name: slug, slug }));
    }
    await inWs(A, async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(memberships).values({ workspaceId: A, userId: user, role: "owner" });
      const engagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Q4",
        startsOn: "2026-10-01",
        endsOn: "2026-12-31",
      });
      for (const visibility of ["shared", "internal"] as const) {
        await createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          engagementId: engagement,
          metricKey: "revenue@shopify",
          rule: "reach",
          // One target per metric and period: the internal one is for the whole engagement.
          period: visibility === "shared" ? "month" : "whole",
          visibility,
          value: visibility === "shared" ? "1000" : "1500",
          validFrom: "2026-10-01",
          createdBy: user,
        });
      }
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("gives a shared reader shared targets only, in every module", async () => {
    const shared = await run(A, "shared");
    const [kpis, goals] = shared.modules;
    const main = kpis?.kind === "ready" ? kpis.answers.main : undefined;
    expect(main?.ok && main.response.targets?.map((t) => t.visibility)).toEqual(["shared"]);
    const listed =
      goals?.kind === "ready" ? goals.targets?.engagements.flatMap((e) => e.targets) : [];
    expect(listed?.map((t) => t.visibility)).toEqual(["shared"]);
    const internal = await run(A, "internal");
    const all = internal.modules[1];
    expect(
      all?.kind === "ready" &&
        all.targets?.engagements.flatMap((e) => e.targets.map((t) => t.visibility)).sort(),
    ).toEqual(["internal", "shared"]);
  });

  it("reads nothing of another workspace's brand", async () => {
    const other = await run(B, "internal");
    const [kpis, goals] = other.modules;
    expect(kpis?.kind === "ready" && kpis.answers.main?.ok).toBe(false);
    expect(goals?.kind === "ready" && goals.targets?.engagements).toEqual([]);
  });

  it("runs every page in order when asked for all, else the one page", async () => {
    const two = definitionOf({
      version: 1,
      controls: [
        { id: "dates", type: "date_range", default: "last_month", interactive: true },
        { id: "vs", type: "compare", default: "none", interactive: false },
      ],
      tabs: [
        { id: "a", name: "A", modules: [{ id: "g", type: "targets" }] },
        { id: "all", name: "All", modules: [{ id: "x", type: "text", body: "Hi" }] },
      ],
    });
    const pages = (tabId: string | undefined, all: boolean, definition = two) =>
      inWs(A, (tx) =>
        runReportPages(tx, {
          brandId: brand,
          definition,
          tabId,
          all,
          values: {},
          today: TODAY,
          now: NOW,
          reader: "shared",
        }),
      );
    const all = await pages(undefined, true);
    expect(all.all).toBe(true);
    expect(all.pages.map((p) => p.tab.id)).toEqual(["a", "all"]);
    // Shared targets only on every page, as on one.
    const goals = all.pages[0].modules[0];
    expect(
      goals?.kind === "ready" &&
        goals.targets?.engagements.flatMap((e) => e.targets.map((t) => t.visibility)),
    ).toEqual(["shared"]);
    // A page whose id is "all" opens on its own: every page is a parameter of its own.
    const one = await pages("all", false);
    expect([one.all, one.pages.map((p) => p.tab.id)]).toEqual([false, ["all"]]);
    // A report of one page has nothing more to show.
    const single = await pages(undefined, true, targetsDef);
    expect([single.all, single.pages.map((p) => p.tab.id)]).toEqual([false, ["t"]]);
  });
});
