// Call and form submission facts (migration 0112, ADR 0049): tenant isolation on all three tables,
// one row per key, counts that never exceed the day's calls, a value null (never 0) where no call
// has one and only then without a currency, restatement by delete and insert only, the tracker
// dimension's kinds, the brand's CallRail lead choices, and the cascade when a connection goes.
// Every name and number is made up.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  callDaily,
  callTrackers,
  connect,
  connections,
  formSubmissionDaily,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conns = { [A]: randomUUID(), [B]: randomUUID() };
const brandOf = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const callRow = (ws: string, over: Partial<typeof callDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  trackerId: "TRK0001",
  source: "Google Paid",
  medium: "cpc",
  campaign: "Spring tune-ups",
  sourceTz: "America/Denver",
  calls: 5,
  answeredCalls: 4,
  voicemailCalls: 1,
  firstTimeCalls: 3,
  answeredFirstTimeCalls: 2,
  durationSeconds: 900,
  answeredDurationSeconds: 840,
  goodLeadCalls: 2,
  notALeadCalls: 1,
  callValue: "350.000000",
  valuedCalls: 2,
  currency: "USD",
  runId: run,
  ...over,
});
const formRow = (ws: string, over: Partial<typeof formSubmissionDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  formName: "Request a quote",
  source: "Google Organic",
  medium: "organic",
  campaign: "",
  sourceTz: "America/Denver",
  submissions: 3,
  firstTimeSubmissions: 2,
  goodLeadSubmissions: 1,
  notALeadSubmissions: 1,
  submissionValue: null,
  valuedSubmissions: 0,
  currency: null,
  runId: run,
  ...over,
});
const trackerRow = (ws: string, over: Partial<typeof callTrackers.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  trackerId: "TRK0001",
  name: "Google Ads call extension",
  type: "source" as const,
  sourceType: "google_ad_extension",
  status: "active" as const,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh calls and form submissions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_calls");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandOf[ws] ?? "",
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conns[ws] ?? "",
          brandId: brandOf[ws] ?? "",
          provider: "callrail",
          externalAccountId: `COM${slug}`,
          name: slug,
        });
        for (const t of ["wh.call_daily", "wh.form_submission_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-01-01', '2026-06-30')`,
          );
        }
        await tx.insert(callDaily).values(callRow(ws));
        await tx.insert(formSubmissionDaily).values(formRow(ws));
        await tx.insert(callTrackers).values(trackerRow(ws));
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows in every table, and nothing with no workspace set", async () => {
    for (const table of [callDaily, formSubmissionDaily, callTrackers]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    for (const t of ["wh.call_daily", "wh.form_submission_daily", "wh.call_trackers"]) {
      expect((await raw.query(`select * from ${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace or onto its connection", async () => {
    expect(
      (await asA((tx) => tx.insert(callDaily).values(callRow(B, { date: "2026-02-11" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(formSubmissionDaily)
            .values(formRow(A, { connectionId: conns[B] ?? "", date: "2026-02-11" })),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (await asA((tx) => tx.insert(callTrackers).values(trackerRow(B, { trackerId: "TRK9" }))))
        ?.code,
    ).toBe("42501");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(callDaily)
        .where(eq(callDaily.connectionId, conns[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
  });

  it("keeps one row per key: a tracker, source, medium and campaign a day; a form likewise", async () => {
    expect((await asA((tx) => tx.insert(callDaily).values(callRow(A))))?.code).toBe("23505");
    expect((await asA((tx) => tx.insert(formSubmissionDaily).values(formRow(A))))?.code).toBe(
      "23505",
    );
    expect((await asA((tx) => tx.insert(callTrackers).values(trackerRow(A))))?.code).toBe("23505");
    // Another campaign, or no tracker at all, is its own row.
    expect(
      await asA((tx) =>
        tx
          .insert(callDaily)
          .values([callRow(A, { campaign: "" }), callRow(A, { trackerId: "", campaign: "x" })]),
      ),
    ).toBeUndefined();
  });

  it("keeps a value null, never 0, where no call has one, and a currency only beside a value", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(callDaily)
        .values(
          callRow(A, { date: "2026-02-12", callValue: null, valuedCalls: 0, currency: null }),
        ),
    );
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ value: callDaily.callValue, currency: callDaily.currency })
        .from(callDaily)
        .where(eq(callDaily.date, "2026-02-12")),
    );
    expect(row).toEqual({ value: null, currency: null });
  });

  it("refuses rows the ADR doesn't allow", async () => {
    const badCalls: Partial<typeof callDaily.$inferInsert>[] = [
      { calls: 0 },
      { answeredCalls: 6 },
      { voicemailCalls: 6 },
      { firstTimeCalls: 6 },
      // Answered first-time calls are both answered and first-time.
      { answeredFirstTimeCalls: 4 },
      { firstTimeCalls: 1 },
      { goodLeadCalls: 3, notALeadCalls: 3 },
      { valuedCalls: 6 },
      { answeredDurationSeconds: 901 },
      { durationSeconds: -1, answeredDurationSeconds: 0 },
      // A value needs calls that have one, and a currency; no value has neither.
      { callValue: "10", valuedCalls: 0 },
      { callValue: null, valuedCalls: 0 },
      { callValue: "10", currency: null },
      { currency: "usd" },
      { sourceTz: "Mars/Olympus" },
    ];
    for (const over of badCalls) {
      expect(
        (
          await asA((tx) =>
            tx.insert(callDaily).values(callRow(A, { date: "2026-03-02", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    const badForms: Partial<typeof formSubmissionDaily.$inferInsert>[] = [
      { submissions: 0 },
      { firstTimeSubmissions: 4 },
      { goodLeadSubmissions: 2, notALeadSubmissions: 2 },
      { submissionValue: "5", valuedSubmissions: 0, currency: "USD" },
    ];
    for (const over of badForms) {
      expect(
        (
          await asA((tx) =>
            tx.insert(formSubmissionDaily).values(formRow(A, { date: "2026-03-02", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    for (const over of [
      { type: "pool" as "source" },
      { status: "deleted" as "active" },
      // A session pool has no source type.
      { type: "session" as const },
      { trackerId: "" },
    ]) {
      expect(
        (
          await asA((tx) =>
            tx.insert(callTrackers).values(trackerRow(A, { trackerId: "T2", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const t of ["call_daily", "form_submission_daily"]) {
      expect(
        (await asA((tx) => tx.execute(sql.raw(`update wh.${t} set run_id = run_id`))))?.code,
        t,
      ).toBe("42501");
    }
  });

  it("upserts a renamed tracker", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(callTrackers)
        .values(trackerRow(A, { name: "Ads call extension", status: "disabled" }))
        .onConflictDoUpdate({
          target: [callTrackers.workspaceId, callTrackers.connectionId, callTrackers.trackerId],
          set: { name: "Ads call extension", status: "disabled" },
        }),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ name: callTrackers.name, status: callTrackers.status }).from(callTrackers),
    );
    expect(rows).toEqual([{ name: "Ads call extension", status: "disabled" }]);
  });

  it("keeps a brand's CallRail lead choices to the ADR's lists, none by default", async () => {
    const [own] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ calls: brands.leadCallRule, forms: brands.leadForms })
        .from(brands)
        .where(eq(brands.id, brandOf[A] ?? "")),
    );
    expect(own).toEqual({ calls: "none", forms: "none" });
    expect(
      await asA((tx) =>
        tx
          .update(brands)
          .set({ leadCallRule: "answered_first_time_calls", leadForms: "qualified_submissions" })
          .where(eq(brands.id, brandOf[A] ?? "")),
      ),
    ).toBeUndefined();
    expect(
      (
        await asA((tx) =>
          tx.execute(
            sql`update brands set lead_call_rule = 'every_call' where id = ${brandOf[A] ?? ""}`,
          ),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (
        await asA((tx) =>
          tx.execute(
            sql`update brands set lead_forms = 'all_calls' where id = ${brandOf[A] ?? ""}`,
          ),
        )
      )?.code,
    ).toBe("23514");
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, conns[B] ?? "")),
    );
    for (const table of [callDaily, formSubmissionDaily, callTrackers]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
    expect(await conn.tenant.withWorkspace(A, (tx) => tx.select().from(callDaily))).toHaveLength(4);
  });
});
