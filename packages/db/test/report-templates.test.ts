// Saved templates (ADR 0019, "Saved templates", migration 0046): a member saves a page or a whole
// report, its definition checked like a report's, and one workspace never sees or changes another's.
import { randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  createReportTemplate,
  deleteReportTemplate,
  getReportTemplate,
  listReportTemplates,
  memberships,
  ReportInvalidError,
  reportTemplates,
  updateReportTemplate,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();

const controls: ReportDefinition["controls"] = [
  { id: "range", type: "date_range", default: "last_month", interactive: true },
  { id: "compare", type: "compare", default: "previous_period", interactive: true },
];
const page: ReportDefinition = {
  version: 1,
  controls,
  tabs: [{ id: "paid", name: "Paid", modules: [{ id: "k", type: "kpis", metrics: ["spend"] }] }],
};
const whole: ReportDefinition = {
  ...page,
  tabs: [...page.tabs, { id: "store", name: "Store", modules: [] }],
};

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
}

describe.runIf(adminUrl)("report templates", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_report_templates");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email, name] of [
      [userA, "a@example.com", "Ada"],
      [userB, "b@example.com", "Bo"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email, name }));
    }
    for (const [ws, slug, userId] of [
      [A, "alpha", userA],
      [B, "bravo", userB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId, role: "member" });
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("saves a page and a whole report, and lists reports first, then pages, by name", async () => {
    const saved = await inA(async (tx) => {
      const p = await createReportTemplate(tx, {
        kind: "tab",
        name: "  Paid   media ",
        purpose: " Spend and clicks, for the monthly call ",
        definition: page,
        userId: userA,
      });
      const r = await createReportTemplate(tx, {
        kind: "report",
        name: "Quarterly review",
        definition: whole,
        userId: userA,
      });
      return { p, r, list: await listReportTemplates(tx) };
    });
    expect(saved.p).toMatchObject({
      kind: "tab",
      name: "Paid media",
      purpose: "Spend and clicks, for the monthly call",
      definition: page,
      updatedBy: "Ada",
    });
    expect(saved.r.purpose).toBe("");
    expect(saved.list.map((t) => [t.kind, t.name])).toEqual([
      ["report", "Quarterly review"],
      ["tab", "Paid media"],
    ]);
  });

  it("refuses what can't be saved, with every reason in words", async () => {
    const twoTabs = await outcome(
      inA((tx) =>
        createReportTemplate(tx, { kind: "tab", name: "Two", definition: whole, userId: userA }),
      ),
    );
    expect(twoTabs).toBeInstanceOf(ReportInvalidError);
    expect((twoTabs as ReportInvalidError).problems).toEqual([
      "A page template has exactly one tab",
    ]);
    const text = await outcome(
      inA((tx) =>
        createReportTemplate(tx, {
          kind: "report",
          name: " ",
          purpose: "x".repeat(501),
          definition: whole,
          userId: userA,
        }),
      ),
    );
    expect((text as ReportInvalidError).problems).toEqual([
      "Name: can't be empty",
      "What it's for: at most 500 characters",
    ]);
    const broken = await outcome(
      inA((tx) =>
        createReportTemplate(tx, {
          kind: "report",
          name: "Broken",
          definition: { version: 1, controls: [], tabs: [] },
          userId: userA,
        }),
      ),
    );
    expect(broken).toBeInstanceOf(ReportInvalidError);
  });

  it("renames, changes what it's for, and deletes", async () => {
    const made = await inA((tx) =>
      createReportTemplate(tx, { kind: "tab", name: "Old", definition: page, userId: userA }),
    );
    const renamed = await inA((tx) =>
      updateReportTemplate(tx, { id: made.id, name: "New", purpose: "Why", userId: userA }),
    );
    expect(renamed).toMatchObject({ name: "New", purpose: "Why", definition: page });
    expect(renamed?.updatedAt.getTime()).toBeGreaterThan(made.updatedAt.getTime());
    expect(await inA((tx) => deleteReportTemplate(tx, made.id))).toBe(true);
    expect(await inA((tx) => getReportTemplate(tx, made.id))).toBeNull();
    expect(await inA((tx) => deleteReportTemplate(tx, made.id))).toBe(false);
    expect(
      await inA((tx) =>
        updateReportTemplate(tx, { id: made.id, name: "Gone", purpose: "", userId: userA }),
      ),
    ).toBeNull();
  });

  describe("tenant isolation", () => {
    it("never shows, changes or deletes another workspace's template", async () => {
      const mine = await inA((tx) =>
        createReportTemplate(tx, { kind: "tab", name: "Mine", definition: page, userId: userA }),
      );
      const seen = await inB(async (tx) => ({
        list: await listReportTemplates(tx),
        one: await getReportTemplate(tx, mine.id),
        renamed: await updateReportTemplate(tx, {
          id: mine.id,
          name: "Taken",
          purpose: "",
          userId: userB,
        }),
        deleted: await deleteReportTemplate(tx, mine.id),
      }));
      expect(seen).toEqual({ list: [], one: null, renamed: null, deleted: false });
      expect((await inA((tx) => getReportTemplate(tx, mine.id)))?.name).toBe("Mine");
    });

    it("shows nothing with no workspace set", async () => {
      const seen = await conn.tenant.withUser(userA, async (tx) => ({
        list: await listReportTemplates(tx),
        rows: await tx.select().from(reportTemplates),
      }));
      expect(seen).toEqual({ list: [], rows: [] });
    });

    it("can't write a template into another workspace", async () => {
      const refused = await outcome(
        inB((tx) =>
          tx.insert(reportTemplates).values({
            workspaceId: A,
            id: randomUUID(),
            kind: "tab",
            name: "Planted",
            definition: page,
          }),
        ),
      );
      expect(refused).toBeInstanceOf(Error);
    });
  });
});
