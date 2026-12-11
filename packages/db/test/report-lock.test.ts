// Reports from a host template (ADR 0019, "Amendment: host templates", migration 0047): a report
// remembers its template, a locked one takes only name and starting-value changes on every write,
// detaching ends that for good, and a template's proposal waits beside the draft chain.
import { randomUUID } from "node:crypto";
import { LOCKED_MESSAGE, type ReportDefinition } from "@backcast/reporting";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createReport,
  detachReport,
  discardDraft,
  getReport,
  memberships,
  publishReport,
  ReportInvalidError,
  reports,
  reportVersions,
  restoreReportVersion,
  saveReport,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
  type StoredReport,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();

const definition: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue", "orders"] }],
    },
  ],
};
const withRange = (range: "last_7_days" | "last_month"): ReportDefinition => ({
  ...definition,
  controls: definition.controls.map((c) =>
    c.type === "date_range" ? { ...c, default: range } : c,
  ),
});
const otherModules: ReportDefinition = {
  ...definition,
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue"] }],
    },
  ],
};
const template = { source: "@example/library", id: "monthly", version: 2, locked: true };

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
}

describe.runIf(adminUrl)("reports from a host template", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const change = (r: StoredReport, userId = userA) => ({
    brandId: r.brandId,
    id: r.id,
    loadedAt: r.updatedAt,
    userId,
  });
  const make = (locked: boolean) =>
    inA((tx) =>
      createReport(tx, {
        brandId: brandA,
        name: "Monthly",
        definition,
        template: { ...template, locked },
        userId: userA,
      }),
    );
  const entries = (reportId: string) =>
    inA((tx) =>
      tx
        .select({ id: reportVersions.id, definition: reportVersions.definition })
        .from(reportVersions)
        .where(eq(reportVersions.reportId, reportId)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_report_lock");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, brand, user] of [
      [A, "alpha", brandA, userA],
      [B, "bravo", brandB, userB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("remembers the template it was made from, locked or not", async () => {
    const locked = await make(true);
    expect(locked.template).toEqual(template);
    expect(locked.templateKey).toBeNull();
    const open = await make(false);
    expect(open.template).toEqual({ ...template, locked: false });
    const plain = await inA((tx) =>
      createReport(tx, { brandId: brandA, name: "Plain", definition, userId: userA }),
    );
    expect(plain.template).toBeNull();
    const both = await outcome(
      inA((tx) =>
        createReport(tx, {
          brandId: brandA,
          name: "Both",
          definition,
          templateKey: "monthly",
          template,
          userId: userA,
        }),
      ),
    );
    expect(both).toBeInstanceOf(ReportInvalidError);
  });

  it("lets a locked report change its name and starting values, and nothing else", async () => {
    const made = await make(true);
    const renamed = await inA((tx) =>
      saveReport(tx, { ...change(made), name: "Renamed", definition: withRange("last_7_days") }),
    );
    expect(renamed?.name).toBe("Renamed");
    if (!renamed) throw new Error("not saved");
    const before = await entries(made.id);
    const refused = await outcome(
      inA((tx) => saveReport(tx, { ...change(renamed), name: "X", definition: otherModules })),
    );
    expect(refused).toBeInstanceOf(ReportInvalidError);
    expect((refused as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
    // The refusal changed nothing: the draft and its history are as they were.
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.name).toBe("Renamed");
    expect(await entries(made.id)).toEqual(before);
  });

  it("refuses to restore an entry the lock doesn't allow", async () => {
    const made = await make(true);
    const outside = randomUUID();
    await inA((tx) =>
      tx.insert(reportVersions).values({
        workspaceId: A,
        id: outside,
        reportId: made.id,
        name: "Old",
        definition: otherModules,
        savedBy: userA,
        savedAt: sql`now() - interval '1 day'`,
      }),
    );
    const refused = await outcome(
      inA((tx) => restoreReportVersion(tx, { ...change(made), entryId: outside })),
    );
    expect((refused as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
  });

  it("discards onto the lock's current definition, keeping the published starting values", async () => {
    const made = await make(true);
    const saved = await inA((tx) =>
      saveReport(tx, { ...change(made), name: "Monthly", definition: withRange("last_7_days") }),
    );
    if (!saved) throw new Error("not saved");
    const published = await inA((tx) => publishReport(tx, change(saved)));
    if (!published) throw new Error("not published");
    // The template moves on (as a locked proposal will): a module goes.
    await inA((tx) =>
      tx
        .update(reports)
        .set({ lockedDefinition: otherModules, definition: otherModules, templateVersion: 3 })
        .where(eq(reports.id, made.id)),
    );
    const now = await inA((tx) => getReport(tx, brandA, made.id));
    if (!now) throw new Error("gone");
    const discarded = await inA((tx) => discardDraft(tx, change(now)));
    expect(discarded?.definition).toEqual({
      ...otherModules,
      controls: withRange("last_7_days").controls,
    });
  });

  it("detaches for good: the report keeps its definition and takes any change", async () => {
    const made = await make(true);
    const detached = await inA((tx) => detachReport(tx, change(made)));
    expect(detached?.template).toBeNull();
    expect(detached?.definition).toEqual(definition);
    if (!detached) throw new Error("not detached");
    const saved = await inA((tx) =>
      saveReport(tx, { ...change(detached), name: "Free", definition: otherModules }),
    );
    expect(saved?.definition).toEqual(otherModules);
  });

  it("keeps a waiting proposal out of the draft chain: saves neither coalesce into it nor prune it", async () => {
    const made = await make(false);
    const proposal = randomUUID();
    await inA((tx) =>
      tx.insert(reportVersions).values({
        workspaceId: A,
        id: proposal,
        reportId: made.id,
        name: "Monthly",
        definition: otherModules,
        savedBy: null,
        templateVersion: 3,
        proposedVersion: 3,
        savedAt: sql`clock_timestamp()`,
      }),
    );
    // The draft entry createReport wrote is the latest of the chain, so this save coalesces into it.
    const saved = await inA((tx) =>
      saveReport(tx, { ...change(made), name: "Monthly", definition: withRange("last_7_days") }),
    );
    expect(saved?.definition).toEqual(withRange("last_7_days"));
    const kept = await inA((tx) =>
      tx
        .select({ definition: reportVersions.definition, proposed: reportVersions.proposedVersion })
        .from(reportVersions)
        .where(and(eq(reportVersions.reportId, made.id), eq(reportVersions.id, proposal))),
    );
    expect(kept).toEqual([{ definition: otherModules, proposed: 3 }]);
    expect(await entries(made.id)).toHaveLength(2);
  });

  it("keeps another workspace out: it can't read, change or detach the report", async () => {
    const made = await make(true);
    expect(await inB((tx) => getReport(tx, brandA, made.id))).toBeNull();
    expect(await inB((tx) => detachReport(tx, change(made, userB)))).toBeNull();
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.template).toEqual(template);
  });
});
