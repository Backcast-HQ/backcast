// What a member may do to reports and share links, through the server actions themselves: only
// owners and admins publish, delete a report someone else made or one that's been published, save
// templates, and make or revoke share links. The role is the one the transaction reads, never the
// page's. The database and the request are mocked; packages/db tests the delete's own filter.
import type * as Db from "@backcast/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Role = "owner" | "admin" | "member";

const WORKSPACE = { id: "11111111-1111-4111-8111-111111111111", slug: "acme" };
const BRAND = "22222222-2222-4222-8222-222222222222";
const REPORT = "33333333-3333-4333-8333-333333333333";
const LINK = "abcdefgh12345678";
const USER = "55555555-5555-4555-8555-555555555555";
const TX = { tx: true };
const LOADED = "2026-12-20T10:00:00.000Z";

/** The role the transaction reads; the page's role is always "owner", to show it isn't used. */
let role: Role = "owner";
const calls: { name: string; args: unknown[] }[] = [];
let deleted = true;
let stored: { dashboard: boolean } | null = { dashboard: false };

const called = (name: string) => calls.filter((c) => c.name === name);
const record =
  <R>(name: string, result: () => R) =>
  (...args: unknown[]) => {
    calls.push({ name, args });
    return Promise.resolve(result());
  };

vi.mock("server-only", () => ({}));
// No operate-as session in these requests (test/operate-as.test.ts covers one).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
// The real module, but for the helpers these actions call.
vi.mock("@backcast/db", async (importOriginal) => {
  const actual = await importOriginal<typeof Db>();
  return {
    ...actual,
    publishReport: record("publishReport", () => ({
      updatedAt: new Date(LOADED),
      publishedVersion: 2,
    })),
    deleteReport: record("deleteReport", () => deleted),
    revokeReportLinks: record("revokeReportLinks", () => 0),
    getReport: record("getReport", () => stored),
    createReportTemplate: record("createReportTemplate", () => ({ name: "Kept" })),
    getBrand: record("getBrand", () => ({ id: BRAND, reportingTimeZone: "UTC" })),
    getPublishedReport: record("getPublishedReport", () => ({ version: 1 })),
    createShareLink: record("createShareLink", () => ({ linkId: LINK, token: "secret" })),
    revokeShareLink: record("revokeShareLink", () => true),
    listShareLinks: record("listShareLinks", () => [{ linkId: LINK, label: "Board pack" }]),
  };
});
vi.mock("../lib/db.ts", () => ({ getDb: vi.fn(), getVault: () => ({}) }));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async () => ({
    user: { id: USER },
    workspace: { ...WORKSPACE, name: "Acme", role: "owner", deleteAfter: null },
    workspaces: [],
  }),
  inWorkspace: async (_ctx: unknown, fn: (tx: unknown, role: Role) => Promise<unknown>) =>
    fn(TX, role),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set("slug", WORKSPACE.slug);
  f.set("brandId", BRAND);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const reports = () => import("../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts");
const sharing = () => import("../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts");

beforeEach(() => {
  vi.unstubAllEnvs();
  calls.length = 0;
  role = "owner";
  deleted = true;
  stored = { dashboard: false };
});

describe("publishing a report", () => {
  it("is refused for a member, and nothing is published", async () => {
    role = "member";
    const { publishReportAction } = await reports();
    const answer = await publishReportAction(form({ reportId: REPORT, loadedAt: LOADED }));
    expect(answer).toEqual({
      error: "Only owners and admins can publish a report. Your changes are saved in the draft.",
    });
    expect(called("publishReport")).toEqual([]);
  });

  it.each(["owner", "admin"] as const)("goes ahead for an %s", async (r) => {
    role = r;
    const { publishReportAction } = await reports();
    const answer = await publishReportAction(form({ reportId: REPORT, loadedAt: LOADED }));
    expect(answer).toEqual({
      done: "Published as version 2. Readers see it now.",
      updatedAt: LOADED,
      version: 2,
    });
    expect(called("publishReport")).toHaveLength(1);
  });
});

describe("deleting a report", () => {
  it("deletes any report for an admin, and stops its links", async () => {
    role = "admin";
    const { deleteReportAction } = await reports();
    await expect(deleteReportAction(form({ reportId: REPORT }))).rejects.toThrow(
      "redirect:/w/acme/b/22222222-2222-4222-8222-222222222222/reports",
    );
    expect(called("deleteReport")[0]?.args).toEqual([TX, BRAND, REPORT, {}]);
    expect(called("revokeReportLinks")).toHaveLength(1);
  });

  it("keeps a member's delete to their own unpublished drafts, in the statement itself", async () => {
    role = "member";
    const { deleteReportAction } = await reports();
    await expect(deleteReportAction(form({ reportId: REPORT }))).rejects.toThrow(/redirect:/);
    expect(called("deleteReport")[0]?.args).toEqual([TX, BRAND, REPORT, { unpublishedBy: USER }]);
  });

  it("tells a member why someone else's, or a published, report stayed", async () => {
    role = "member";
    deleted = false;
    const { deleteReportAction } = await reports();
    expect(await deleteReportAction(form({ reportId: REPORT }))).toEqual({
      error:
        "Only owners and admins can delete a report someone else made, or one that's been published.",
    });
    expect(called("revokeReportLinks")).toEqual([]);
  });

  it("still says the Dashboard goes only with its brand", async () => {
    deleted = false;
    stored = { dashboard: true };
    const { deleteReportAction } = await reports();
    expect(await deleteReportAction(form({ reportId: REPORT }))).toEqual({
      error: "The Dashboard can't be deleted: it goes only with its brand.",
    });
  });
});

describe("saving a template", () => {
  const template = () =>
    form({ kind: "tab", name: "Kept", purpose: "", definition: JSON.stringify({ version: 1 }) });

  it("is refused for a member, and nothing is saved", async () => {
    role = "member";
    const { saveTemplateAction } = await reports();
    expect(await saveTemplateAction(template())).toEqual({
      error: "Only owners and admins can save templates.",
    });
    expect(called("createReportTemplate")).toEqual([]);
  });

  it("goes ahead for an admin", async () => {
    role = "admin";
    const { saveTemplateAction } = await reports();
    expect(await saveTemplateAction(template())).toEqual({
      done: "Template “Kept” saved. It's under Add tab and New report, in Your templates.",
    });
  });
});

describe("share links", () => {
  const newLink = () => form({ kind: "saved_report", reportId: REPORT, label: "", through: "" });
  const revoke = () => form({ linkId: LINK });

  it("refuses a member's new link, and makes none", async () => {
    role = "member";
    const { createShareLinkAction } = await sharing();
    const answer = await createShareLinkAction({}, newLink());
    expect(answer.error).toBe("Only owners and admins make and revoke share links.");
    expect(answer.url).toBeUndefined();
    expect(called("createShareLink")).toEqual([]);
  });

  it("makes an admin's", async () => {
    role = "admin";
    const { createShareLinkAction } = await sharing();
    const answer = await createShareLinkAction({}, newLink());
    expect(answer.linkId).toBe(LINK);
    expect(called("createShareLink")).toHaveLength(1);
  });

  it("refuses a member's revoke, even of a link they made, and revokes nothing", async () => {
    role = "member";
    const { revokeShareLinkAction } = await sharing();
    expect(await revokeShareLinkAction({}, revoke())).toEqual({
      error: "Only owners and admins make and revoke share links.",
    });
    expect(called("revokeShareLink")).toEqual([]);
  });

  it("revokes an owner's", async () => {
    const { revokeShareLinkAction } = await sharing();
    expect(await revokeShareLinkAction({}, revoke())).toEqual({
      done: "Share link “Board pack” revoked. It no longer works.",
    });
    expect(called("revokeShareLink")).toHaveLength(1);
  });
});
