// The builder's live preview reads one brand's data, in the workspace it's asked from: a brand in
// another workspace isn't found, so nothing of it is run, and a draft can't point a module at
// another brand, since every query is compiled for the brand asked for.
import { randomUUID } from "node:crypto";
import { brands, connect, workspaces, type Connection, type ScopedTx } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { previewTab } from "../lib/report-preview.ts";

const W = randomUUID();
const V = randomUUID();
const mine = randomUUID();
const theirs = randomUUID();
const NOW = new Date("2026-12-15T17:00:00Z");

const draft = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", interactive: true, default: "last_30_days" },
    { id: "compare", type: "compare", interactive: true, default: "previous_period" },
  ],
  tabs: [
    {
      id: "overview",
      name: "Overview",
      modules: [
        { id: "kpis", type: "kpis", metrics: ["spend"] },
        { id: "broken", type: "kpis", metrics: [] },
      ],
    },
    { id: "second", name: "Second", modules: [{ id: "note", type: "text", title: "Notes" }] },
  ],
};

describe.runIf(adminUrl)("previewTab", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inW = <T>(id: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(id, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_report_preview");
    c = connect(db.appUrl, { max: 2 });
    for (const [workspace, brand, slug] of [
      [W, mine, "preview-w"],
      [V, theirs, "preview-v"],
    ] as const) {
      await inW(workspace, async (tx) => {
        await tx.insert(workspaces).values({ id: workspace, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: workspace,
          id: brand,
          name: "Store",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("runs the asked page of the workspace's own brand, each module or why it can't be", async () => {
    const got = await inW(W, (tx) =>
      previewTab(tx, { brandId: mine, draft, tabId: undefined, now: NOW }),
    );
    expect(got?.ok).toBe(true);
    if (!got?.ok) return;
    expect(got.brand.id).toBe(mine);
    expect(got.run.tab.id).toBe("overview");
    expect(got.run.modules.map((m) => m.kind)).toEqual(["ready", "broken"]);
    const [ready] = got.run.modules;
    if (ready?.kind !== "ready") throw new Error("expected a module that ran");
    expect(ready.compiled.queries.every((q) => q.request.brand_id === mine)).toBe(true);
    // The days run to yesterday in the brand's zone.
    expect(got.run.resolved.range.days.to).toBe("2026-12-14");

    const second = await inW(W, (tx) =>
      previewTab(tx, { brandId: mine, draft, tabId: "second", now: NOW }),
    );
    expect(second?.ok && second.run.tab.id).toBe("second");
  });

  it("refuses a brand in another workspace", async () => {
    const got = await inW(W, (tx) =>
      previewTab(tx, { brandId: theirs, draft, tabId: undefined, now: NOW }),
    );
    expect(got).toBeNull();
  });

  it("says why a draft it can't read can't be previewed", async () => {
    const got = await inW(W, (tx) =>
      previewTab(tx, {
        brandId: mine,
        draft: { version: 1, tabs: "no" },
        tabId: undefined,
        now: NOW,
      }),
    );
    expect(got).toMatchObject({ ok: false });
    expect(got && !got.ok && got.problems.length).toBeGreaterThan(0);
  });
});
