// Saved reports (ADR 0019, migration 0035): a definition is checked before it's written, a save
// that lost a race is refused with who won, and one workspace never sees or changes another's.
import { randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createReport,
  deleteReport,
  duplicateReport,
  ensureDashboard,
  getPublishedReport,
  getReport,
  listReports,
  memberships,
  publishReport,
  postgresError,
  ReportConflictError,
  ReportInvalidError,
  reports,
  saveReport,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandA2 = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userA2 = randomUUID();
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
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue", "orders"], targets: true }],
    },
  ],
};

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
}

describe.runIf(adminUrl)("reports", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_reports");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email, name] of [
      [userA, "a@example.com", "Ada"],
      [userA2, "a2@example.com", null],
      [userB, "b@example.com", "Bo"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email, name }));
    }
    for (const [ws, slug, ids, members] of [
      [A, "alpha", [brandA, brandA2], [userA, userA2]],
      [B, "bravo", [brandB], [userB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of ids) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: `${slug} ${id.slice(0, 4)}`,
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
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

  it("makes a report and reads it back as stored", async () => {
    const made = await inA((tx) =>
      createReport(tx, {
        brandId: brandA,
        name: "  Monthly   report ",
        definition,
        templateKey: "monthly",
        userId: userA,
      }),
    );
    expect(made).toMatchObject({
      brandId: brandA,
      name: "Monthly report",
      templateKey: "monthly",
      updatedBy: "Ada",
      definition,
    });
    expect(await inA((tx) => getReport(tx, brandA, made.id))).toEqual(made);
    // Another brand's id never finds it.
    expect(await inA((tx) => getReport(tx, brandA2, made.id))).toBeNull();
  });

  it("refuses a definition that doesn't parse, an empty name and a bad template key", async () => {
    const broken = {
      ...definition,
      tabs: [{ id: "t", name: "T", modules: [{ id: "k", type: "kpis", metrics: [] }] }],
    };
    const bad = await outcome(
      inA((tx) =>
        createReport(tx, { brandId: brandA, name: "X", definition: broken, userId: userA }),
      ),
    );
    expect(bad).toBeInstanceOf(ReportInvalidError);
    expect((bad as ReportInvalidError).problems).toEqual([
      "Tab 1, module 1 (kpis), Metrics: pick a metric",
    ]);
    expect(
      await outcome(
        inA((tx) => createReport(tx, { brandId: brandA, name: " ", definition, userId: userA })),
      ),
    ).toBeInstanceOf(ReportInvalidError);
    expect(
      await outcome(
        inA((tx) =>
          createReport(tx, {
            brandId: brandA,
            name: "X",
            definition,
            templateKey: "Not A Key",
            userId: userA,
          }),
        ),
      ),
    ).toBeInstanceOf(ReportInvalidError);
  });

  it("saves over what was loaded, and refuses a save that lost a race, naming who won", async () => {
    const made = await inA((tx) =>
      createReport(tx, { brandId: brandA, name: "Race", definition, userId: userA }),
    );
    const changed: ReportDefinition = {
      ...definition,
      controls: [
        { id: "range", type: "date_range", default: "last_90_days", interactive: false },
        { id: "compare", type: "compare", default: "none", interactive: false },
      ],
    };
    const first = await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        name: "Race won",
        definition: changed,
        loadedAt: made.updatedAt,
        userId: userA2,
      }),
    );
    expect(first).toMatchObject({
      name: "Race won",
      definition: changed,
      updatedBy: "a2@example.com",
    });
    expect(first?.updatedAt.getTime()).toBeGreaterThanOrEqual(made.updatedAt.getTime());

    const late = await outcome(
      inA((tx) =>
        saveReport(tx, {
          brandId: brandA,
          id: made.id,
          name: "Race lost",
          definition,
          loadedAt: made.updatedAt,
          userId: userA,
        }),
      ),
    );
    expect(late).toBeInstanceOf(ReportConflictError);
    expect((late as ReportConflictError).updatedBy).toBe("a2@example.com");
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.name).toBe("Race won");

    // Saving again from the newer copy works.
    const again = await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        name: "Race again",
        definition,
        loadedAt: first?.updatedAt ?? new Date(0),
        userId: userA,
      }),
    );
    expect(again?.name).toBe("Race again");
  });

  it("lists a brand's reports, most recently saved first", async () => {
    const list = await inA((tx) => listReports(tx, brandA));
    expect(list.map((r) => r.name)).toEqual(["Race again", "Monthly report"]);
    expect(await inA((tx) => listReports(tx, brandA2))).toEqual([]);
  });

  it("keeps a report when the member who saved it leaves", async () => {
    const made = await inA((tx) =>
      createReport(tx, { brandId: brandA2, name: "Left", definition, userId: userA2 }),
    );
    await inA((tx) =>
      tx.execute(sql`delete from memberships where workspace_id = ${A} and user_id = ${userA2}`),
    );
    expect(await inA((tx) => getReport(tx, brandA2, made.id))).toMatchObject({ updatedBy: null });
  });

  describe("tenant isolation", () => {
    let reportA: string;
    beforeAll(async () => {
      reportA = (
        await inA((tx) =>
          createReport(tx, { brandId: brandA, name: "Private", definition, userId: userA }),
        )
      ).id;
    });

    it("another workspace sees none of A's reports", async () => {
      expect(await inB((tx) => listReports(tx, brandA))).toEqual([]);
      expect(await inB((tx) => getReport(tx, brandA, reportA))).toBeNull();
      expect(await inB((tx) => tx.select().from(reports))).toEqual([]);
    });

    it("another workspace can't save over or delete A's report", async () => {
      const updatedAt =
        (await inA((tx) => getReport(tx, brandA, reportA)))?.updatedAt ?? new Date(0);
      expect(
        await inB((tx) =>
          saveReport(tx, {
            brandId: brandA,
            id: reportA,
            name: "Taken",
            definition,
            loadedAt: updatedAt,
            userId: userB,
          }),
        ),
      ).toBeNull();
      expect(await inB((tx) => deleteReport(tx, brandA, reportA))).toBe(false);
      expect((await inA((tx) => getReport(tx, brandA, reportA)))?.name).toBe("Private");
    });

    it("can't make a report on another workspace's brand", async () => {
      const failed = await outcome(
        inB((tx) => createReport(tx, { brandId: brandA, name: "X", definition, userId: userB })),
      );
      expect(postgresError(failed)?.code).toBe("23503");
    });

    it("can't write a row into another workspace", async () => {
      const failed = await outcome(
        inB((tx) =>
          tx.insert(reports).values({
            workspaceId: A,
            id: randomUUID(),
            brandId: brandA,
            name: "X",
            definition,
          }),
        ),
      );
      expect(postgresError(failed)?.code).toBe("42501");
    });

    it("deletes its own", async () => {
      expect(await inA((tx) => deleteReport(tx, brandA, reportA))).toBe(true);
      expect(await inA((tx) => getReport(tx, brandA, reportA))).toBeNull();
    });
  });

  it("deletes, for one person, only a report they made that was never published", async () => {
    const make = (userId: string, name: string) =>
      inA((tx) => createReport(tx, { brandId: brandA, name, definition, userId }));
    const theirs = await make(userA, "Theirs");
    const mine = await make(userA, "Mine");
    const shown = await make(userA, "Shown");
    expect(mine.createdBy).toBe(userA);
    await inA((tx) =>
      publishReport(tx, {
        brandId: brandA,
        id: shown.id,
        loadedAt: shown.updatedAt,
        userId: userA,
      }),
    );
    const only = { unpublishedBy: userA };
    // Someone else's draft, and one of theirs that readers see, stay.
    const someoneElse = { unpublishedBy: randomUUID() };
    expect(await inA((tx) => deleteReport(tx, brandA, theirs.id, someoneElse))).toBe(false);
    expect(await inA((tx) => deleteReport(tx, brandA, shown.id, only))).toBe(false);
    expect(await inA((tx) => getReport(tx, brandA, theirs.id))).not.toBeNull();
    expect(await inA((tx) => getReport(tx, brandA, shown.id))).not.toBeNull();
    // Their own draft goes.
    expect(await inA((tx) => deleteReport(tx, brandA, mine.id, only))).toBe(true);
    expect(await inA((tx) => getReport(tx, brandA, mine.id))).toBeNull();
    // Another workspace, with the right person named, still can't.
    expect(await inB((tx) => deleteReport(tx, brandA, theirs.id, only))).toBe(false);
    for (const r of [theirs, shown]) await inA((tx) => deleteReport(tx, brandA, r.id));
  });

  it("goes with its brand", async () => {
    const made = await inB((tx) =>
      createReport(tx, { brandId: brandB, name: "B", definition, userId: userB }),
    );
    await inB((tx) => tx.execute(sql`delete from brands where id = ${brandB}`));
    expect(await inB((tx) => getReport(tx, brandB, made.id))).toBeNull();
  });

  it("makes a brand one Dashboard, published, first on the list, and never deleted alone", async () => {
    await inA((tx) =>
      createReport(tx, { brandId: brandA2, name: "Older", definition, userId: userA }),
    );
    // Two at once make one.
    const [one, two] = await Promise.all([
      inA((tx) =>
        ensureDashboard(tx, { brandId: brandA2, name: "Dashboard", definition, userId: userA }),
      ),
      inA((tx) =>
        ensureDashboard(tx, { brandId: brandA2, name: "Dashboard", definition, userId: userA2 }),
      ),
    ]);
    expect(two.id).toBe(one.id);
    expect(one).toMatchObject({ dashboard: true, templateKey: "dashboard", publishedVersion: 1 });
    expect(await inA((tx) => getPublishedReport(tx, brandA2, one.id))).toMatchObject({
      version: 1,
      name: "Dashboard",
    });
    // Asked again, it's the same one, as it is now.
    const again = await inA((tx) =>
      ensureDashboard(tx, { brandId: brandA2, name: "Other", definition, userId: userA }),
    );
    expect([again.id, again.name]).toEqual([one.id, "Dashboard"]);
    const listed = await inA((tx) => listReports(tx, brandA2));
    expect(listed[0]).toMatchObject({ id: one.id, dashboard: true });
    expect(listed.slice(1).every((r) => !r.dashboard)).toBe(true);
    expect(await inA((tx) => deleteReport(tx, brandA2, one.id))).toBe(false);
    expect(await inA((tx) => getReport(tx, brandA2, one.id))).not.toBeNull();
    // A copy is an ordinary report.
    const copy = await inA((tx) =>
      duplicateReport(tx, { brandId: brandA2, id: one.id, name: "Copy", userId: userA }),
    );
    expect(copy?.dashboard).toBe(false);
    expect(await inA((tx) => deleteReport(tx, brandA2, copy?.id ?? ""))).toBe(true);
    // Another workspace can't see it or make one for a brand it doesn't have.
    expect(await inB((tx) => listReports(tx, brandA2))).toEqual([]);
    await expect(
      inB((tx) =>
        ensureDashboard(tx, { brandId: brandA2, name: "Dashboard", definition, userId: userB }),
      ),
    ).rejects.toThrow();
  });
});
