// Draft and publish (ADR 0019 amendment, migration 0044): saves go to the draft and its history,
// readers read only a published version, every change is checked against what the person saw, and
// one workspace never sees or changes another's history.
import { randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createReport,
  discardDraft,
  getPublishedReport,
  getReport,
  KEEP_DRAFT_SAVES,
  listReportHistory,
  memberships,
  publishReport,
  ReportConflictError,
  ReportInvalidError,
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
const userA2 = randomUUID();
const userB = randomUUID();

const withMetrics = (metrics: string[]): ReportDefinition => ({
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [{ id: "summary", name: "Summary", modules: [{ id: "kpis", type: "kpis", metrics }] }],
});
const first = withMetrics(["revenue"]);
const second = withMetrics(["revenue", "orders"]);
const third = withMetrics(["sessions"]);

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
}

describe.runIf(adminUrl)("report versions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const make = (name: string) =>
    inA((tx) => createReport(tx, { brandId: brandA, name, definition: first, userId: userA }));
  const change = (r: StoredReport, userId = userA) => ({
    brandId: brandA,
    id: r.id,
    loadedAt: r.updatedAt,
    userId,
  });
  const save = (r: StoredReport, definition: ReportDefinition, userId = userA, name = r.name) =>
    inA(async (tx) => {
      const saved = await saveReport(tx, { ...change(r, userId), name, definition });
      if (!saved) throw new Error("no report");
      return saved;
    });
  const publish = (r: StoredReport) =>
    inA(async (tx) => {
      const done = await publishReport(tx, change(r));
      if (!done) throw new Error("no report");
      return done;
    });
  const history = (r: StoredReport) => inA((tx) => listReportHistory(tx, brandA, r.id));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_report_versions");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email, name] of [
      [userA, "a@example.com", "Ada"],
      [userA2, "a2@example.com", "Abe"],
      [userB, "b@example.com", "Bo"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email, name }));
    }
    for (const [ws, slug, brand, members] of [
      [A, "alpha", brandA, [userA, userA2]],
      [B, "bravo", brandB, [userB]],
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
        for (const userId of members) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role: "member" });
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("starts a report as an unpublished draft that readers can't read", async () => {
    const made = await make("Draft only");
    expect(made.publishedVersion).toBeNull();
    expect(await inA((tx) => getPublishedReport(tx, brandA, made.id))).toBeNull();
    expect(await history(made)).toMatchObject([
      { version: null, name: "Draft only", savedBy: "Ada" },
    ]);
  });

  it("publishes the draft as numbered versions; saves after don't reach readers", async () => {
    const made = await make("Published");
    const v1 = await publish(made);
    expect(v1.publishedVersion).toBe(1);
    const draft = await save(v1, second);
    const read = await inA((tx) => getPublishedReport(tx, brandA, made.id));
    expect(read).toMatchObject({ version: 1, definition: first, publishedBy: "Ada" });
    const v2 = await publish(draft);
    expect(v2.publishedVersion).toBe(2);
    expect(await inA((tx) => getPublishedReport(tx, brandA, made.id))).toMatchObject({
      version: 2,
      definition: second,
    });
    expect((await history(v2)).map((e) => e.version)).toEqual([2, null, 1, null]);
  });

  it("coalesces a person's saves, but not another's or across a publish", async () => {
    const made = await make("Coalesced");
    const a = await save(made, second);
    const b = await save(a, third);
    expect(await history(b)).toHaveLength(1);
    expect(await inA((tx) => getReport(tx, brandA, made.id))).toMatchObject({ definition: third });
    const c = await save(b, first, userA2);
    expect((await history(c)).map((e) => e.savedBy)).toEqual(["Abe", "Ada"]);
    const d = await publish(c);
    await save(d, second, userA2);
    expect((await history(d)).map((e) => e.version)).toEqual([null, 1, null, null]);
  });

  it("refuses a save, publish, discard or restore made from a stale page", async () => {
    const made = await make("Raced");
    const published = await publish(made);
    const moved = await save(published, second, userA2);
    expect(moved.updatedAt.getTime()).toBeGreaterThanOrEqual(published.updatedAt.getTime());
    const [entry] = await history(moved);
    if (!entry) throw new Error("no history");
    for (const attempt of [
      () => inA((tx) => saveReport(tx, { ...change(published), name: "Raced", definition: third })),
      () => inA((tx) => publishReport(tx, change(published))),
      () => inA((tx) => discardDraft(tx, change(published))),
      () => inA((tx) => restoreReportVersion(tx, { ...change(published), entryId: entry.id })),
    ]) {
      const refused = await outcome(attempt());
      expect(refused).toBeInstanceOf(ReportConflictError);
      expect(refused).toMatchObject({ updatedBy: "Abe" });
    }
  });

  it("discards the draft back to the published version, and refuses before a publish", async () => {
    const made = await make("Discarded");
    expect(await outcome(inA((tx) => discardDraft(tx, change(made))))).toBeInstanceOf(
      ReportInvalidError,
    );
    const published = await publish(made);
    const draft = await save(published, third, userA, "Renamed");
    const back = await inA((tx) => discardDraft(tx, change(draft)));
    expect(back).toMatchObject({ name: "Discarded", definition: first, publishedVersion: 1 });
  });

  it("restores an entry into the draft, keeping the draft it replaces", async () => {
    const made = await make("Restored");
    const v1 = await publish(made);
    const draft = await save(v1, third);
    const published = (await history(draft)).find((e) => e.version === 1);
    if (!published) throw new Error("no version 1");
    const restored = await inA((tx) =>
      restoreReportVersion(tx, { ...change(draft), entryId: published.id }),
    );
    expect(restored).toMatchObject({ definition: first, publishedVersion: 1 });
    const [restoredEntry, kept] = await history(draft);
    expect(restoredEntry).toMatchObject({ version: null, restoredFrom: published.id });
    // The replaced draft is its saver's own entry, kept once.
    expect(kept).toMatchObject({ version: null, savedBy: "Ada", restoredFrom: null });
    expect((await history(draft)).map((e) => e.version)).toEqual([null, null, 1, null]);
    const keptDefinition = await inA((tx) =>
      tx
        .select({ definition: reportVersions.definition })
        .from(reportVersions)
        .where(sql`${reportVersions.id} = ${kept?.id ?? ""}`),
    );
    expect(keptDefinition).toEqual([{ definition: third }]);
    // A save right after a restore starts its own entry, so the restore stays in history.
    if (!restored) throw new Error("not restored");
    await save(restored, second);
    expect((await history(draft))[1]).toMatchObject({ restoredFrom: published.id });
  });

  it("prunes draft saves beyond the newest kept, never a published version", async () => {
    const made = await make("Pruned");
    const v1 = await publish(made);
    await inA((tx) =>
      tx.insert(reportVersions).values(
        Array.from({ length: KEEP_DRAFT_SAVES + 5 }, (_, i) => ({
          workspaceId: A,
          id: randomUUID(),
          reportId: made.id,
          name: "Pruned",
          definition: first,
          savedBy: userA2,
          savedAt: new Date(Date.UTC(2020, 0, 1, 0, i)),
        })),
      ),
    );
    await save(v1, second);
    const kept = await history(v1);
    expect(kept.filter((e) => e.version === null)).toHaveLength(KEEP_DRAFT_SAVES);
    expect(kept.filter((e) => e.version === 1)).toHaveLength(1);
  });

  describe("tenant isolation", () => {
    let report: StoredReport;
    beforeAll(async () => {
      report = await publish(await make("A's own"));
    });

    it("another workspace reads none of A's versions or history", async () => {
      expect(await inB((tx) => getPublishedReport(tx, brandA, report.id))).toBeNull();
      expect(await inB((tx) => listReportHistory(tx, brandA, report.id))).toEqual([]);
      expect(await inB((tx) => tx.select().from(reportVersions))).toEqual([]);
    });

    it("another workspace can't publish, discard or restore A's report", async () => {
      const [entry] = await history(report);
      if (!entry) throw new Error("no history");
      const as = { brandId: brandA, id: report.id, loadedAt: report.updatedAt, userId: userB };
      expect(await inB((tx) => publishReport(tx, as))).toBeNull();
      expect(await inB((tx) => discardDraft(tx, as))).toBeNull();
      expect(await inB((tx) => restoreReportVersion(tx, { ...as, entryId: entry.id }))).toBeNull();
      expect(await inA((tx) => getReport(tx, brandA, report.id))).toMatchObject({
        publishedVersion: 1,
        updatedAt: report.updatedAt,
      });
    });

    it("shows nothing with no workspace set", async () => {
      const seen = await conn.tenant.withUser(userA, async (tx) => ({
        published: await getPublishedReport(tx, brandA, report.id),
        history: await listReportHistory(tx, brandA, report.id),
        rows: await tx.select().from(reportVersions),
      }));
      expect(seen).toEqual({ published: null, history: [], rows: [] });
    });

    it("can't write a history row into another workspace", async () => {
      const refused = await outcome(
        inB((tx) =>
          tx.insert(reportVersions).values({
            workspaceId: A,
            id: randomUUID(),
            reportId: report.id,
            name: "Sneaky",
            definition: first,
          }),
        ),
      );
      expect(refused).toBeInstanceOf(Error);
    });
  });

  it("goes with its report", async () => {
    const made = await publish(await make("Gone"));
    await inA((tx) => tx.execute(sql`delete from reports where id = ${made.id}`));
    expect(
      await inA((tx) =>
        tx
          .select()
          .from(reportVersions)
          .where(sql`${reportVersions.reportId} = ${made.id}`),
      ),
    ).toEqual([]);
  });
});
