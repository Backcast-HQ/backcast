// A template's new versions reaching reports made from it (ADR 0019, "Amendment: host templates",
// seam 3): a host lists its reports and proposes, only ever in one workspace and for its own
// templates. An unlocked report keeps its draft until its people choose; a locked one follows.
import { randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createReport,
  detachReport,
  duplicateReport,
  getPublishedReport,
  getReport,
  listReportHistory,
  listReportsFromTemplate,
  memberships,
  proposeReportDraft,
  publishReport,
  ReportConflictError,
  ReportInvalidError,
  saveReport,
  reportVersions,
  settleTemplateProposal,
  templateReportServices,
  users,
  useTemplateProposal,
  waitingTemplateProposal,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const SOURCE = "@example/library";

const v1: ReportDefinition = {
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
const v2: ReportDefinition = {
  ...v1,
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue"] }],
    },
  ],
};
const v3: ReportDefinition = { ...v2, tabs: v2.tabs.map((t) => ({ ...t, name: "At a glance" })) };
const mineRange = (d: ReportDefinition): ReportDefinition => ({
  ...d,
  controls: d.controls.map((c) => (c.type === "date_range" ? { ...c, default: "last_7_days" } : c)),
});

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
}

describe.runIf(adminUrl)("template proposals", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const make = (templateId: string, locked: boolean, ws = A) =>
    conn.tenant.withWorkspace(ws, (tx) =>
      createReport(tx, {
        brandId: ws === A ? brandA : brandB,
        name: "Monthly",
        definition: v1,
        template: { source: SOURCE, id: templateId, version: 1, locked },
        userId: ws === A ? userA : userB,
      }),
    );
  const propose = (
    reportId: string,
    templateId: string,
    version: number,
    definition: unknown,
    publish?: boolean,
  ) =>
    inA((tx) =>
      proposeReportDraft(tx, {
        source: SOURCE,
        reportId,
        templateId,
        version,
        definition,
        ...(publish === undefined ? {} : { publish }),
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_report_proposals");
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

  it("lists one workspace's reports from a template, and only the plugin's own", async () => {
    const one = await make("listed", false);
    const two = await make("listed", true);
    await make("listed", false, B);
    await make("other", false);
    const listed = await inA((tx) =>
      listReportsFromTemplate(tx, { source: SOURCE, templateId: "listed" }),
    );
    expect(listed.map((r) => r.id).sort()).toEqual([one.id, two.id].sort());
    expect(listed.find((r) => r.id === two.id)).toMatchObject({
      templateVersion: 1,
      locked: true,
      publishedVersion: null,
    });
    expect(
      await inA((tx) =>
        listReportsFromTemplate(tx, { source: "@example/other", templateId: "listed" }),
      ),
    ).toEqual([]);
  });

  it("leaves an unlocked report's draft alone: the proposal waits, then Keep mine settles it", async () => {
    const made = await make("open", false);
    const saved = await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: userA,
        name: "Mine",
        definition: mineRange(v1),
      }),
    );
    if (!saved) throw new Error("not saved");
    expect(await propose(made.id, "open", 2, v2)).toBe("proposed");
    const after = await inA((tx) => getReport(tx, brandA, made.id));
    expect(after?.definition).toEqual(mineRange(v1));
    // Nobody's open builder conflicts: updated_at didn't move.
    expect(after?.updatedAt).toEqual(saved.updatedAt);
    const history = await inA((tx) => listReportHistory(tx, brandA, made.id));
    expect(history[0]).toMatchObject({ savedBy: null, templateVersion: 2, proposedVersion: 2 });
    // Retrying the same version, or an older one, does nothing.
    expect(await propose(made.id, "open", 2, v2)).toBe("skipped");
    expect(await propose(made.id, "open", 1, v2)).toBe("skipped");
    // A member's save after it still coalesces into their own draft entry, not the proposal.
    await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        loadedAt: saved.updatedAt,
        userId: userA,
        name: "Mine",
        definition: v1,
      }),
    );
    expect(
      (await inA((tx) => listReportHistory(tx, brandA, made.id))).filter(
        (e) => e.proposedVersion === 2,
      ),
    ).toHaveLength(1);
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: made.id, version: 2 })),
    ).toBe(true);
    expect((await inA((tx) => getReport(tx, brandA, made.id)))?.template?.version).toBe(2);
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: made.id, version: 2 })),
    ).toBe(false);
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: made.id, version: 9 })),
    ).toBe(false);
  });

  it("carries a version waiting for review onto a copy, which can then take it", async () => {
    const made = await make("open", false);
    expect(await propose(made.id, "open", 2, v2)).toBe("proposed");
    const copy = await inA((tx) =>
      duplicateReport(tx, { brandId: brandA, id: made.id, name: "Copy", userId: userA }),
    );
    if (!copy) throw new Error("not copied");
    expect(copy.template).toMatchObject({ version: 1, locked: false });
    expect(copy.definition).toEqual(v1);
    const waiting = await inA((tx) => waitingTemplateProposal(tx, brandA, copy.id));
    expect(waiting).toMatchObject({ version: 2, definition: v2 });
    // Its History names the copy on the waiting entry too.
    const history = await inA((tx) => listReportHistory(tx, brandA, copy.id));
    expect(history.map((e) => e.name)).toEqual(["Copy", "Copy"]);
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: copy.id, version: 2 })),
    ).toBe(true);
    // Settling the copy leaves the original's proposal waiting.
    expect(await inA((tx) => waitingTemplateProposal(tx, brandA, made.id))).toMatchObject({
      version: 2,
    });
    // A copy of a report with nothing waiting has nothing waiting.
    const settled = await inA((tx) =>
      duplicateReport(tx, { brandId: brandA, id: copy.id, name: "Copy 2", userId: userA }),
    );
    if (!settled) throw new Error("not copied");
    expect(settled.template?.version).toBe(2);
    expect(await inA((tx) => waitingTemplateProposal(tx, brandA, settled.id))).toBeNull();
  });

  it("refuses to publish an unlocked report for its template", async () => {
    const made = await make("nopub", false);
    expect(await outcome(propose(made.id, "nopub", 2, v2, true))).toBeInstanceOf(
      ReportInvalidError,
    );
    expect(await outcome(propose(made.id, "nopub", 2, { version: 1 }))).toBeInstanceOf(
      ReportInvalidError,
    );
  });

  it("moves a locked report onto the new version, keeping its name and starting values", async () => {
    const made = await make("locked", true);
    const saved = await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: userA,
        name: "Ours",
        definition: mineRange(v1),
      }),
    );
    if (!saved) throw new Error("not saved");
    expect(await propose(made.id, "locked", 2, v2)).toBe("proposed");
    const after = await inA((tx) => getReport(tx, brandA, made.id));
    expect(after).toMatchObject({
      name: "Ours",
      definition: mineRange(v2),
      template: { version: 2, locked: true },
    });
    // A builder open from before gets a conflict, with no member named.
    const stale = await outcome(
      inA((tx) =>
        saveReport(tx, {
          brandId: brandA,
          id: made.id,
          loadedAt: saved.updatedAt,
          userId: userA,
          name: "Ours",
          definition: mineRange(v1),
        }),
      ),
    );
    expect(stale).toBeInstanceOf(ReportConflictError);
    expect((stale as ReportConflictError).updatedBy).toBeNull();
    expect((stale as ReportConflictError).byTemplate).toBe(true);
    // A report its people never published stays unpublished, even with publish.
    expect(await propose(made.id, "locked", 3, v3, true)).toBe("proposed");
    expect(await inA((tx) => getPublishedReport(tx, brandA, made.id))).toBeNull();
    // Once they've published, publish makes the next version at once, written by the template.
    const now = await inA((tx) => getReport(tx, brandA, made.id));
    if (!now) throw new Error("gone");
    await inA((tx) =>
      publishReport(tx, { brandId: brandA, id: made.id, loadedAt: now.updatedAt, userId: userA }),
    );
    expect(await propose(made.id, "locked", 4, v2, true)).toBe("published");
    const published = await inA((tx) => getPublishedReport(tx, brandA, made.id));
    expect(published).toMatchObject({ version: 2, name: "Ours", definition: mineRange(v2) });
    const [publish, draft] = await inA((tx) => listReportHistory(tx, brandA, made.id));
    expect(publish).toMatchObject({
      version: 2,
      savedBy: null,
      templateVersion: 4,
      proposedVersion: null,
    });
    expect(draft).toMatchObject({
      version: null,
      savedBy: null,
      templateVersion: 4,
      proposedVersion: null,
    });
  });

  it("lets a newer proposal supersede one under review, and Use it settles only the reviewed one", async () => {
    const made = await make("review", false);
    expect(await propose(made.id, "review", 2, mineRange(v2))).toBe("proposed");
    expect(await propose(made.id, "review", 3, v3)).toBe("proposed");
    const history = await inA((tx) => listReportHistory(tx, brandA, made.id));
    const two = history.find((e) => e.proposedVersion === 2);
    if (!two) throw new Error("no proposal");
    // The proposal is kept as the template gave it, so Review shows every change.
    const [entry] = await inA((tx) =>
      tx
        .select({ definition: reportVersions.definition })
        .from(reportVersions)
        .where(eq(reportVersions.id, two.id)),
    );
    expect(entry?.definition).toEqual(mineRange(v2));
    // Use it keeps the report's own starting values (v1's), and settles that proposal only.
    const used = await inA((tx) =>
      useTemplateProposal(tx, {
        brandId: brandA,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: userA,
        entryId: two.id,
        startingValues: "mine",
      }),
    );
    expect(used?.definition).toEqual(v2);
    expect(used?.template?.version).toBe(2);
    // v3 is still newer than what the report follows, so it still prompts.
    const after = await inA((tx) => getReport(tx, brandA, made.id));
    const latest = Math.max(
      ...(await inA((tx) => listReportHistory(tx, brandA, made.id))).map(
        (e) => e.proposedVersion ?? 0,
      ),
    );
    expect(after?.template?.version).toBe(2);
    expect(latest).toBe(3);
  });

  it("lets Use it take the template's starting values too, and refuses anything but a waiting proposal", async () => {
    const made = await make("adopt", false);
    expect(await propose(made.id, "adopt", 2, mineRange(v2))).toBe("proposed");
    const history = await inA((tx) => listReportHistory(tx, brandA, made.id));
    const proposal = history.find((e) => e.proposedVersion === 2);
    const draft = history.find((e) => e.proposedVersion === null);
    if (!proposal || !draft) throw new Error("no entries");
    const base = { brandId: brandA, id: made.id, loadedAt: made.updatedAt, userId: userA };
    expect(
      await inA((tx) =>
        useTemplateProposal(tx, { ...base, entryId: draft.id, startingValues: "template" }),
      ),
    ).toBeNull();
    const used = await inA((tx) =>
      useTemplateProposal(tx, { ...base, entryId: proposal.id, startingValues: "template" }),
    );
    expect(used?.definition).toEqual(mineRange(v2));
    const latest = await inA((tx) => listReportHistory(tx, brandA, made.id));
    expect(latest[0]).toMatchObject({ restoredFrom: proposal.id, proposedVersion: null });
    if (!used) throw new Error("not used");
    // Once used, the same proposal can't be used again: the report already follows it.
    expect(
      await inA((tx) =>
        useTemplateProposal(tx, {
          ...base,
          loadedAt: used.updatedAt,
          entryId: proposal.id,
          startingValues: "mine",
        }),
      ),
    ).toBeNull();
    // A newer one, used from a stale page, conflicts.
    expect(await propose(made.id, "adopt", 3, v3)).toBe("proposed");
    const three = (await inA((tx) => listReportHistory(tx, brandA, made.id))).find(
      (e) => e.proposedVersion === 3,
    );
    if (!three) throw new Error("no proposal");
    expect(
      await outcome(
        inA((tx) =>
          useTemplateProposal(tx, { ...base, entryId: three.id, startingValues: "mine" }),
        ),
      ),
    ).toBeInstanceOf(ReportConflictError);
    // Detached, nothing waiting can be used.
    await inA((tx) => detachReport(tx, { ...base, loadedAt: used.updatedAt }));
    expect(
      await inA((tx) =>
        useTemplateProposal(tx, {
          ...base,
          loadedAt: used.updatedAt,
          entryId: three.id,
          startingValues: "mine",
        }),
      ),
    ).toBeNull();
  });

  it("takes two proposals of the same version at once as one proposed and one skipped", async () => {
    const made = await make("race", false);
    const answers = await Promise.all([
      propose(made.id, "race", 2, v2),
      propose(made.id, "race", 2, v2),
    ]);
    expect(answers.sort()).toEqual(["proposed", "skipped"]);
  });

  it("answers detached for a report from another template, a detached one, or none", async () => {
    const made = await make("gone", true);
    expect(await propose("not-a-uuid", "gone", 2, v2)).toBe("detached");
    expect(await outcome(propose(made.id, "gone", 2_147_483_648, v2))).toBeInstanceOf(
      ReportInvalidError,
    );
    expect(await propose(made.id, "elsewhere", 2, v2)).toBe("detached");
    expect(
      await inA((tx) =>
        proposeReportDraft(tx, {
          source: "@example/other",
          reportId: made.id,
          templateId: "gone",
          version: 2,
          definition: v2,
        }),
      ),
    ).toBe("detached");
    await inA((tx) =>
      detachReport(tx, { brandId: brandA, id: made.id, loadedAt: made.updatedAt, userId: userA }),
    );
    expect(await propose(made.id, "gone", 2, v2)).toBe("detached");
    // Detached comes first: even a definition that fails the checks gets that answer.
    expect(await propose(made.id, "gone", 2, { version: 1 })).toBe("detached");
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: made.id, version: 2 })),
    ).toBe(false);
    expect(await propose(randomUUID(), "gone", 2, v2)).toBe("detached");
  });

  it("never reaches another workspace's report", async () => {
    const theirs = await make("theirs", true, B);
    const ours = await make("theirs", true);
    // The same template in both workspaces: each lists only its own.
    expect(
      (
        await inB((tx) => listReportsFromTemplate(tx, { source: SOURCE, templateId: "theirs" }))
      ).map((r) => r.id),
    ).toEqual([theirs.id]);
    expect(
      (
        await inA((tx) => listReportsFromTemplate(tx, { source: SOURCE, templateId: "theirs" }))
      ).map((r) => r.id),
    ).toEqual([ours.id]);
    expect(await propose(theirs.id, "theirs", 2, v2)).toBe("detached");
    expect(
      await inA((tx) => settleTemplateProposal(tx, { brandId: brandB, id: theirs.id, version: 2 })),
    ).toBe(false);
    expect((await inB((tx) => getReport(tx, brandB, theirs.id)))?.template?.version).toBe(1);
  });

  it("binds a plugin's services to its own name: one workspace per call, its own templates only", async () => {
    const ours = await make("bound", false);
    const theirs = await make("bound", false, B);
    const plugin = templateReportServices(conn.tenant, SOURCE);
    const other = templateReportServices(conn.tenant, "@example/another");
    expect((await plugin.listFromTemplate(A, "bound")).map((r) => r.id)).toEqual([ours.id]);
    expect((await plugin.listFromTemplate(B, "bound")).map((r) => r.id)).toEqual([theirs.id]);
    // Another plugin with a template of the same id reaches none of them.
    expect(await other.listFromTemplate(A, "bound")).toEqual([]);
    expect(
      await other.proposeDraft(A, {
        reportId: ours.id,
        templateId: "bound",
        version: 2,
        definition: v2,
      }),
    ).toBe("detached");
    // A source the plugin passes is ignored: the bound name wins.
    expect(
      await other.proposeDraft(A, {
        reportId: ours.id,
        templateId: "bound",
        version: 2,
        definition: v2,
        source: SOURCE,
      } as never),
    ).toBe("detached");
    // A report in another workspace than the one named is out of reach.
    expect(
      await plugin.proposeDraft(A, {
        reportId: theirs.id,
        templateId: "bound",
        version: 2,
        definition: v2,
      }),
    ).toBe("detached");
    expect(
      await plugin.proposeDraft(A, {
        reportId: ours.id,
        templateId: "bound",
        version: 2,
        definition: v2,
      }),
    ).toBe("proposed");
    await expect(plugin.listFromTemplate("not-a-uuid", "bound")).rejects.toThrow();
  });

  it("finds the proposal to review: the newest newer than what the report follows, in its own workspace", async () => {
    const made = await make("waiting", false);
    const locked = await make("waiting-locked", true);
    expect(await inA((tx) => waitingTemplateProposal(tx, brandA, made.id))).toBeNull();
    expect(await propose(made.id, "waiting", 2, v2)).toBe("proposed");
    expect(await propose(made.id, "waiting", 3, v3)).toBe("proposed");
    const waiting = await inA((tx) => waitingTemplateProposal(tx, brandA, made.id));
    expect(waiting?.version).toBe(3);
    expect(waiting?.definition).toEqual(v3);
    // Another workspace, or the wrong brand, finds nothing.
    expect(await inB((tx) => waitingTemplateProposal(tx, brandA, made.id))).toBeNull();
    expect(await inA((tx) => waitingTemplateProposal(tx, brandB, made.id))).toBeNull();
    // A locked report takes its proposals as drafts: nothing waits.
    expect(await propose(locked.id, "waiting-locked", 2, v2)).toBe("proposed");
    expect(await inA((tx) => waitingTemplateProposal(tx, brandA, locked.id))).toBeNull();
    // Once settled, nothing older prompts.
    await inA((tx) => settleTemplateProposal(tx, { brandId: brandA, id: made.id, version: 3 }));
    expect(await inA((tx) => waitingTemplateProposal(tx, brandA, made.id))).toBeNull();
  });
});
