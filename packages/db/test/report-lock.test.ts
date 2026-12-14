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
  duplicateReport,
  discardDraft,
  getPublishedReport,
  getReport,
  KEEP_DRAFT_SAVES,
  listReportHistory,
  memberships,
  publishReport,
  ReportConflictError,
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

  it("copies a report's draft and its template, lock and all, unpublished, in its own workspace only", async () => {
    const made = await make(true);
    const draft = await inA((tx) =>
      saveReport(tx, { ...change(made), name: "Monthly", definition: withRange("last_7_days") }),
    );
    if (!draft) throw new Error("not saved");
    await inA((tx) => publishReport(tx, change(draft)));
    const copy = await inA((tx) =>
      duplicateReport(tx, { brandId: brandA, id: made.id, name: " Monthly  copy ", userId: userA }),
    );
    if (!copy) throw new Error("not copied");
    expect(copy.id).not.toBe(made.id);
    expect(copy.name).toBe("Monthly copy");
    expect(copy.definition).toEqual(withRange("last_7_days"));
    expect(copy.template).toEqual({ ...template, locked: true });
    expect(await inA((tx) => getPublishedReport(tx, brandA, copy.id))).toBeNull();
    expect(await inA((tx) => listReportHistory(tx, brandA, copy.id))).toHaveLength(1);
    // The copy keeps to the same lock: it can't change more than its starting values.
    const refused = await outcome(
      inA((tx) => saveReport(tx, { ...change(copy), name: "X", definition: otherModules })),
    );
    expect(refused).toBeInstanceOf(ReportInvalidError);
    // Another workspace, or a wrong brand, copies nothing; a blank name is refused.
    expect(
      await inB((tx) =>
        duplicateReport(tx, { brandId: brandA, id: made.id, name: "Theirs", userId: userB }),
      ),
    ).toBeNull();
    expect(
      await inB((tx) =>
        duplicateReport(tx, { brandId: brandB, id: made.id, name: "Theirs", userId: userB }),
      ),
    ).toBeNull();
    expect(
      await outcome(
        inA((tx) =>
          duplicateReport(tx, { brandId: brandA, id: made.id, name: " ", userId: userA }),
        ),
      ),
    ).toBeInstanceOf(ReportInvalidError);
  });

  it("refuses to publish a draft the lock no longer allows, publishing nothing", async () => {
    const made = await make(true);
    // The lock moves on without the draft (as a template's proposal could leave it).
    await inA((tx) =>
      tx.update(reports).set({ lockedDefinition: otherModules }).where(eq(reports.id, made.id)),
    );
    const now = await inA((tx) => getReport(tx, brandA, made.id));
    if (!now) throw new Error("gone");
    const refused = await outcome(inA((tx) => publishReport(tx, change(now))));
    expect((refused as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.publishedVersion).toBeNull();
  });

  it("keeps a refused change out even when the caller catches the error in its transaction", async () => {
    const made = await make(true);
    await inA(async (tx) => {
      await outcome(saveReport(tx, { ...change(made), name: "Sneaky", definition: otherModules }));
    });
    const after = await inA((tx) => getReport(tx, brandA, made.id));
    expect(after).toMatchObject({ name: "Monthly", definition });
  });

  it("fails closed on a lock this release can't read", async () => {
    const made = await make(true);
    await inA((tx) =>
      tx
        .update(reports)
        .set({ lockedDefinition: { version: 99 } })
        .where(eq(reports.id, made.id)),
    );
    const now = await inA((tx) => getReport(tx, brandA, made.id));
    if (!now) throw new Error("gone");
    const save = await outcome(
      inA((tx) => saveReport(tx, { ...change(now), name: "X", definition })),
    );
    expect((save as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
    const publish = await outcome(inA((tx) => publishReport(tx, change(now))));
    expect((publish as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
    const [entry] = await inA((tx) => listReportHistory(tx, brandA, made.id));
    if (!entry) throw new Error("no history");
    const restore = await outcome(
      inA((tx) => restoreReportVersion(tx, { ...change(now), entryId: entry.id })),
    );
    expect((restore as ReportInvalidError).problems).toEqual([LOCKED_MESSAGE]);
  });

  it("restores an entry that differs from the lock only in its starting values", async () => {
    const made = await make(true);
    const week = randomUUID();
    await inA((tx) =>
      tx.insert(reportVersions).values({
        workspaceId: A,
        id: week,
        reportId: made.id,
        name: "Week",
        definition: withRange("last_7_days"),
        savedBy: userA,
        savedAt: sql`now() - interval '1 day'`,
      }),
    );
    const restored = await inA((tx) =>
      restoreReportVersion(tx, { ...change(made), entryId: week }),
    );
    expect(restored?.definition).toEqual(withRange("last_7_days"));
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
    const plain = await inA((tx) =>
      createReport(tx, { brandId: brandA, name: "Plain", definition, userId: userA }),
    );
    // An ordinary report has nothing to detach, and isn't touched.
    expect((await inA((tx) => detachReport(tx, change(plain))))?.updatedAt).toEqual(
      plain.updatedAt,
    );
    // From a page loaded before someone else's save, it's a conflict, not a quiet success.
    await inA((tx) => saveReport(tx, { ...change(plain), name: "Plain, renamed", definition }));
    const stale = await inA((tx) => detachReport(tx, change(plain))).catch((e: unknown) => e);
    expect(stale).toBeInstanceOf(ReportConflictError);
    // Named, as any other conflict names who saved.
    expect((stale as ReportConflictError).updatedBy).not.toBeNull();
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
    // Saves past the kept number, each a new entry (backdated past coalescing), never prune it.
    await inA((tx) =>
      tx.execute(sql`
        insert into report_versions (workspace_id, id, report_id, name, definition, saved_by, saved_at)
        select ${A}, gen_random_uuid(), ${made.id}, 'Monthly', ${JSON.stringify(definition)}::jsonb,
               ${userA}, now() - make_interval(hours => n)
        from generate_series(1, ${KEEP_DRAFT_SAVES}) n`),
    );
    const latest = await inA((tx) => getReport(tx, brandA, made.id));
    if (!latest) throw new Error("gone");
    // The save coalesces into the draft entry, then prunes the chain back to the kept number.
    await inA((tx) => saveReport(tx, { ...change(latest), name: "Monthly", definition }));
    const after = await entries(made.id);
    expect(after).toHaveLength(KEEP_DRAFT_SAVES + 1);
    expect(after.some((e) => e.id === proposal)).toBe(true);
  });

  it("keeps another workspace out: it can't read, change or detach the report", async () => {
    const made = await make(true);
    expect(await inB((tx) => getReport(tx, brandA, made.id))).toBeNull();
    expect(await inB((tx) => detachReport(tx, change(made, userB)))).toBeNull();
    expect(
      await inB((tx) => saveReport(tx, { ...change(made, userB), name: "X", definition })),
    ).toBeNull();
    expect(await inB((tx) => discardDraft(tx, change(made, userB)))).toBeNull();
    expect(await inB((tx) => getPublishedReport(tx, brandA, made.id))).toBeNull();
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.template).toEqual(template);
  });
});
