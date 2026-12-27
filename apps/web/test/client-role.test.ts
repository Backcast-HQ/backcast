// A client (ADR 0060) is refused by default: every page, route and action that lets one in is held
// to the lists here, so opening another is a reviewed decision. Then the pages they do get run
// against Postgres as a client, in their read-only transaction.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  brands,
  connect,
  createReport,
  getReport,
  listReportsAsPublished,
  memberships,
  NotAMemberError,
  publishReport,
  saveReport,
  setMemberAccess,
  users,
  withMember,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brandPages } from "../lib/brand-nav.ts";
import { CLIENT_REFUSAL, pageReader } from "../lib/clients.ts";
import { dashboardStarter, loadDashboard } from "../lib/dashboard.ts";
import { shownReport } from "../lib/report-shown.ts";
import { loadPostsTab } from "../lib/social-posts.ts";
import { settingsNav, workspaceNav } from "../lib/workspace-nav.ts";

const role = vi.hoisted(() => ({ is: "client" as string }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async (slug: string) => ({
    user: { id: "me" },
    workspace: { id: "w", slug, name: slug, role: role.is, deleteAfter: null },
  }),
}));

const WEB = join(import.meta.dirname, "..");
const W = "app/(app)/w/[slug]/";
const B = `${W}b/[brandId]/`;

/** Where a client may read: `clients: "read"` or its check, and why it's theirs. */
const READS: Record<string, string> = {
  [`${W}layout.tsx`]: "the menu: their brands",
  [`${W}page.tsx`]: "their brands",
  [`${W}settings/members/page.tsx`]: "Your access: their own brands, and leaving",
  [`${B}page.tsx`]: "the brand's Overview, shared targets and notes only",
  [`${B}reports/page.tsx`]: "published reports",
  [`${B}reports/[reportId]/page.tsx`]: "a published report",
  [`${B}reports/[reportId]/csv/route.ts`]: "a published report's numbers",
  [`${B}social/page.tsx`]: "the brand's social posts",
  [`${B}logo/[sha256]/route.ts`]: "the brand's logo",
  "lib/assistant/panel.ts": "the brand's theme, with no assistant",
};
/** The only actions a client may run, and the only transactions they may write in. */
const WRITES = [`${W}settings/members/actions.ts`];

const SKIP_DIRS = new Set(["node_modules", ".next", "test-results", "playwright-report", "test"]);
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name) || name.startsWith("e2e")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(path) ? [relative(WEB, path)] : [];
  });
}
const matching = (pattern: RegExp) =>
  files(WEB)
    .filter((path) => pattern.test(readFileSync(join(WEB, path), "utf8")))
    .sort();

describe("what a client may open", () => {
  it("is only the pages listed", () => {
    expect(matching(/clients: "read"[ ,}]/).filter((p) => p !== "lib/workspace.ts")).toEqual(
      Object.keys(READS).sort(),
    );
  });

  it("is no action but leaving", () => {
    expect(matching(/clients: "write"/)).toEqual(WRITES);
    expect(matching(/\ballowClients:/)).toEqual(WRITES);
    const text = readFileSync(join(WEB, WRITES[0] as string), "utf8");
    expect(text.match(/allowClients:.*/g)).toEqual([
      "allowClients: (ctx, _slug, userId) => userId === ctx.user.id,",
    ]);
  });

  it("is what their menus list", () => {
    expect(brandPages("/w/acme/b/1", true).flat()).toEqual([
      expect.objectContaining({ label: "Overview", href: "/w/acme/b/1" }),
      expect.objectContaining({ label: "Reports" }),
      expect.objectContaining({ label: "Social posts" }),
    ]);
    expect(workspaceNav("acme", [], "client").map((i) => i.label)).toEqual([
      "Brands",
      "Your access",
    ]);
    expect(settingsNav("acme", "client")).toEqual([]);
    // Everyone else's are as they were.
    expect(brandPages("/w/acme/b/1").flat()).toHaveLength(10);
    expect(workspaceNav("acme", [], "member").map((i) => i.label)).toEqual([
      "Brands",
      "Health",
      "Settings",
    ]);
  });

  it("never reads internal targets, whatever the URL asks for", () => {
    expect(pageReader("client", true)).toBe("shared");
    expect(pageReader("member", true)).toBe("internal");
    expect(pageReader("member", false)).toBe("shared");
    // No page a client may open names a reader of its own.
    for (const path of Object.keys(READS)) {
      const text = readFileSync(join(WEB, path), "utf8");
      expect(text, path).not.toMatch(/reader: [^,;]*"internal"/);
    }
  });
});

describe("a client's server actions", () => {
  beforeEach(() => {
    role.is = "client";
  });
  const wrap = async (options: { allowClients?: () => boolean } = {}) => {
    const { workspaceAction, asError } = await import("../lib/workspace-action.ts");
    const ran = vi.fn(async (..._args: [string] | [object, FormData]) => ({ error: "" }));
    return { ran, action: workspaceAction(asError, ran, options) };
  };
  const form = (...slugs: string[]) => {
    const f = new FormData();
    for (const s of slugs) f.append("slug", s);
    return f;
  };

  it("are refused before they run, however the workspace is named", async () => {
    const { ran, action } = await wrap();
    expect(await action("acme")).toEqual({ error: CLIENT_REFUSAL });
    expect(await action({}, form("acme"))).toEqual({ error: CLIENT_REFUSAL });
    expect(ran).not.toHaveBeenCalled();
  });

  it("are refused when the workspace is named in an object, or not at all", async () => {
    const { ran, action } = await wrap();
    const anyhow = action as unknown as (...args: unknown[]) => Promise<{ error: string }>;
    expect(await anyhow({ slug: "acme", label: "x" })).toEqual({ error: CLIENT_REFUSAL });
    expect(await anyhow({}, { slug: "acme" })).toEqual({ error: CLIENT_REFUSAL });
    for (const args of [[], [{}], [{ workspace: "acme" }], [{ slug: ["acme"] }], [form()]]) {
      expect((await anyhow(...args)).error, JSON.stringify(args)).toMatch(/couldn't be checked/);
    }
    expect(ran).not.toHaveBeenCalled();
  });

  it("run when they say clients may, and for everyone else", async () => {
    const leaving = await wrap({ allowClients: () => true });
    await leaving.action("acme");
    expect(leaving.ran).toHaveBeenCalledOnce();
    role.is = "member";
    const { ran, action } = await wrap();
    await action("acme");
    expect(ran).toHaveBeenCalledOnce();
  });
});

describe.runIf(adminUrl)("a client's pages", () => {
  const A = randomUUID();
  const brand = randomUUID();
  const other = randomUUID();
  const owner = randomUUID();
  const client = randomUUID();
  const NOW = new Date("2026-12-15T17:00:00Z");
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  let june = "";
  const asOwner = <T>(fn: (tx: ScopedTx) => Promise<T>) => withMember(c.tenant, owner, A, fn);
  const asClient = <T>(fn: (tx: ScopedTx) => Promise<T>) =>
    withMember(c.tenant, client, A, fn, { clients: "read" });
  const overview = (tx: ScopedTx, brandId: string, make: boolean) =>
    loadDashboard(tx, {
      brandId,
      userId: owner,
      make,
      now: NOW,
      tabId: undefined,
      picks: undefined,
      reader: "shared",
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_clients");
    c = connect(db.appUrl, { max: 3 });
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [client, "client@example.com"],
    ] as const) {
      await c.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "A", slug: "web-clients" });
      for (const id of [brand, other]) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name: "b",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: client, role: "member" },
      ]);
      await setMemberAccess(tx, client, { role: "client", brandIds: [brand] });
      const definition = dashboardStarter("online_store", []);
      const made = await createReport(tx, {
        brandId: brand,
        name: "June",
        definition,
        userId: owner,
      });
      const at = { brandId: brand, id: made.id, userId: owner };
      await publishReport(tx, { ...at, loadedAt: made.updatedAt });
      const now = await getReport(tx, brand, made.id);
      if (!now) throw new Error("no report");
      await saveReport(tx, { ...at, name: "June draft", definition, loadedAt: now.updatedAt });
      june = made.id;
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("show the Overview without making anything, then the published Dashboard", async () => {
    expect(await asClient((tx) => overview(tx, brand, false))).toMatchObject({
      ok: true,
      report: null,
    });
    // Asked to make one, the transaction refuses: the page never asks.
    await expect(asClient((tx) => overview(tx, brand, true))).rejects.toThrow();
    const made = await asOwner((tx) => overview(tx, brand, true));
    expect(await asClient((tx) => overview(tx, brand, false))).toMatchObject({
      ok: true,
      report: { id: made?.report?.id },
    });
    expect(await asClient((tx) => overview(tx, other, false))).toBeNull();
  });

  it("show a report as published, and the social posts", async () => {
    await asClient(async (tx) => {
      const names = (await listReportsAsPublished(tx, brand)).map((r) => r.name);
      expect(names).toContain("June");
      expect(await shownReport(tx, brand, june)).toMatchObject({ name: "June", version: 1 });
      expect(await loadPostsTab(tx, brand, {}, NOW, "shared")).toMatchObject({ source: null });
      expect(await loadPostsTab(tx, other, {}, NOW, "shared")).toBeNull();
    });
    expect((await asOwner((tx) => getReport(tx, brand, june)))?.name).toBe("June draft");
  });

  it("refuse them everything that doesn't let clients in", async () => {
    await expect(withMember(c.tenant, client, A, async () => "ran")).rejects.toThrow(
      NotAMemberError,
    );
  });
});
