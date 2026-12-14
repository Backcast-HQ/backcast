// A host's brandAllowance and workspaceLinks services, through a fake plugin: a refused brand comes
// back to the form with its reason and link, and links reach the workspace's menu for the roles
// they're given to. The plugin list, the database and the request context are mocked; the lock
// and count behind brandAllowance are tested against Postgres in packages/db.
import { definePlugin, type BackcastPlugin, type HostLink } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
const created: string[] = [];
const locked: string[] = [];
let activeBrands = 0;
let role: "owner" | "admin" | "member" = "owner";

const WORKSPACE = { id: "11111111-1111-4111-8111-111111111111", slug: "acme" };
const TX = { tx: true };

vi.mock("server-only", () => ({}));
// No operate-as session in these requests (test/operate-as.test.ts covers one).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("@backcast/db", () => ({
  lockActiveBrandCount: async (tx: unknown, workspaceId: string) => {
    expect(tx).toBe(TX);
    locked.push(workspaceId);
    return activeBrands;
  },
  createBrand: async (_tx: unknown, _workspaceId: string, input: { name: string }) => {
    created.push(input.name);
    return { id: "22222222-2222-4222-8222-222222222222" };
  },
  createWorkspace: vi.fn(),
  postgresError: () => null,
  SlugTakenError: class extends Error {},
}));
vi.mock("../lib/db.ts", () => ({ getDb: vi.fn() }));
vi.mock("../lib/session.ts", () => ({ requireUser: vi.fn() }));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async () => ({
    user: { id: "u" },
    workspace: { ...WORKSPACE, name: "Acme", role },
    workspaces: [],
  }),
  inWorkspace: async (_ctx: unknown, fn: (tx: unknown, role: string) => Promise<unknown>) =>
    fn(TX, role),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
// Adding a brand refreshes the workspace's layout (the menu lists it); there's no cache here.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const BRAND_FORM = () => {
  const form = new FormData();
  form.set("name", "Harbor Tea");
  form.set("timeZone", "Europe/London");
  form.set("currency", "GBP");
  form.set("businessType", "online_store");
  return form;
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  registered.length = 0;
  created.length = 0;
  locked.length = 0;
  activeBrands = 0;
  role = "owner";
});

describe("brandAllowance", () => {
  it("adds the brand with no plugin, without locking or counting", async () => {
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    await expect(addBrandAction("acme", {}, BRAND_FORM())).rejects.toThrow(
      "redirect:/w/acme/b/22222222-2222-4222-8222-222222222222",
    );
    expect(created).toEqual(["Harbor Tea"]);
    expect(locked).toEqual([]);
  });

  it("asks the host with the active brand count, under the lock, and adds when allowed", async () => {
    const asked: unknown[] = [];
    registered.push(
      definePlugin({
        name: "limits",
        services: {
          brandAllowance: (workspace, active) => {
            asked.push([workspace, active]);
            return { ok: true };
          },
        },
      }),
    );
    activeBrands = 3;
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    await expect(addBrandAction("acme", {}, BRAND_FORM())).rejects.toThrow(/redirect:/);
    expect(locked).toEqual([WORKSPACE.id]);
    expect(asked).toEqual([[WORKSPACE, 3]]);
    expect(created).toEqual(["Harbor Tea"]);
  });

  it("shows a refusal's reason and link in the form, and adds nothing", async () => {
    registered.push(
      definePlugin({
        name: "limits",
        services: {
          brandAllowance: (_workspace, active) =>
            active >= 10
              ? {
                  ok: false,
                  reason: "This workspace has all the brands it can have.",
                  action: { label: "See options", href: "https://host.example/options" },
                }
              : { ok: true },
        },
      }),
    );
    activeBrands = 10;
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    const state = await addBrandAction("acme", {}, BRAND_FORM());
    expect(state).toMatchObject({
      error: "This workspace has all the brands it can have.",
      action: { label: "See options", href: "https://host.example/options" },
      values: { name: "Harbor Tea" },
    });
    expect(created).toEqual([]);
  });

  it("drops a refusal's link that isn't safe to show, keeping the reason", async () => {
    registered.push(
      definePlugin({
        name: "limits",
        services: {
          brandAllowance: () => ({
            ok: false,
            reason: "No more brands.",
            action: { label: "Click", href: "javascript:alert(1)" },
          }),
        },
      }),
    );
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    const state = await addBrandAction("acme", {}, BRAND_FORM());
    expect(state.error).toBe("No more brands.");
    expect(state).not.toHaveProperty("action");
  });

  it("isn't asked for a member who can't add brands", async () => {
    const brandAllowance = vi.fn(() => ({ ok: true as const }));
    registered.push(definePlugin({ name: "limits", services: { brandAllowance } }));
    role = "member";
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    const state = await addBrandAction("acme", {}, BRAND_FORM());
    expect(state.error).toMatch(/owners and admins/);
    expect(brandAllowance).not.toHaveBeenCalled();
  });

  it("fails the request when the service throws, adding nothing", async () => {
    registered.push(
      definePlugin({
        name: "limits",
        services: {
          brandAllowance: () => {
            throw new Error("allowance service down");
          },
        },
      }),
    );
    const { addBrandAction } = await import("../app/(app)/create-actions.ts");
    await expect(addBrandAction("acme", {}, BRAND_FORM())).rejects.toThrow(
      "allowance service down",
    );
    expect(created).toEqual([]);
  });
});

describe("workspaceLinks", () => {
  const byRole = (_w: unknown, r: string): HostLink[] =>
    r === "member"
      ? []
      : [
          { label: "Account", href: "https://host.example/account?w=acme" },
          { label: "Help", href: "/help" },
        ];

  it("adds nothing to the menu with no plugin", async () => {
    const { workspaceLinks } = await import("../lib/plugins.ts");
    const { workspaceNav } = await import("../lib/workspace-nav.ts");
    const links = await workspaceLinks(WORKSPACE, "owner");
    expect(links).toEqual([]);
    expect(workspaceNav("acme", links).map((i) => i.label)).toEqual([
      "Brands",
      "Health",
      "Settings",
    ]);
  });

  it("puts the host's links in the menu for the roles it gives them to", async () => {
    const asked: unknown[] = [];
    registered.push(
      definePlugin({
        name: "links",
        services: {
          workspaceLinks: (workspace, r) => {
            asked.push([workspace, r]);
            return byRole(workspace, r);
          },
        },
      }),
    );
    const { workspaceLinks } = await import("../lib/plugins.ts");
    const { workspaceNav } = await import("../lib/workspace-nav.ts");
    for (const r of ["owner", "admin"] as const) {
      const nav = workspaceNav("acme", await workspaceLinks(WORKSPACE, r));
      expect(nav.slice(-2)).toEqual([
        {
          href: "https://host.example/account?w=acme",
          label: "Account",
          icon: "settings",
          host: true,
        },
        { href: "/help", label: "Help", icon: "settings", host: true },
      ]);
    }
    const member = workspaceNav("acme", await workspaceLinks(WORKSPACE, "member"));
    expect(member.some((i) => i.host)).toBe(false);
    expect(asked).toEqual([
      [WORKSPACE, "owner"],
      [WORKSPACE, "admin"],
      [WORKSPACE, "member"],
    ]);
  });

  it("drops links that aren't safe to show", async () => {
    registered.push(
      definePlugin({
        name: "links",
        services: {
          workspaceLinks: () => [
            { label: "Script", href: "javascript:alert(1)" },
            { label: "Elsewhere", href: "//evil.example/" },
            { label: "", href: "/empty-label" },
            { label: "Fine", href: "https://host.example/" },
          ],
        },
      }),
    );
    const { workspaceLinks } = await import("../lib/plugins.ts");
    expect(await workspaceLinks(WORKSPACE, "owner")).toEqual([
      { label: "Fine", href: "https://host.example/" },
    ]);
  });

  it("keeps an icon from the fixed set and shows it in the menu", async () => {
    registered.push(
      definePlugin({
        name: "links",
        services: {
          workspaceLinks: () => [
            { label: "Billing", href: "https://host.example/billing", icon: "billing" },
            { label: "Help", href: "/help", icon: "help" },
            { label: "Account", href: "/account" },
          ],
        },
      }),
    );
    const { workspaceLinks } = await import("../lib/plugins.ts");
    const { workspaceNav } = await import("../lib/workspace-nav.ts");
    const links = await workspaceLinks(WORKSPACE, "owner");
    expect(links).toEqual([
      { label: "Billing", href: "https://host.example/billing", icon: "billing" },
      { label: "Help", href: "/help", icon: "help" },
      { label: "Account", href: "/account" },
    ]);
    expect(workspaceNav("acme", links).slice(-3)).toEqual([
      { href: "https://host.example/billing", label: "Billing", icon: "card", host: true },
      { href: "/help", label: "Help", icon: "help", host: true },
      // No icon: the menu's usual one, as before icons.
      { href: "/account", label: "Account", icon: "settings", host: true },
    ]);
  });

  it("shows a link whose icon isn't one of the set, without the icon", async () => {
    registered.push(
      definePlugin({
        name: "links",
        services: {
          // Plugins are untyped at runtime: these reach the core all the same.
          workspaceLinks: () =>
            [
              { label: "Rocket", href: "/a", icon: "rocket" },
              { label: "Number", href: "/b", icon: 7 },
              { label: "Object", href: "/c", icon: { name: "billing" } },
              { label: "Proto", href: "/d", icon: "toString" },
              { label: "Case", href: "/e", icon: "Billing" },
            ] as unknown as HostLink[],
        },
      }),
    );
    const { workspaceLinks } = await import("../lib/plugins.ts");
    const { workspaceNav } = await import("../lib/workspace-nav.ts");
    const links = await workspaceLinks(WORKSPACE, "owner");
    expect(links).toEqual([
      { label: "Rocket", href: "/a" },
      { label: "Number", href: "/b" },
      { label: "Object", href: "/c" },
      { label: "Proto", href: "/d" },
      { label: "Case", href: "/e" },
    ]);
    expect(
      workspaceNav("acme", links)
        .filter((i) => i.host)
        .map((i) => i.icon),
    ).toEqual(["settings", "settings", "settings", "settings", "settings"]);
  });

  it("logs a service that throws and shows no links", async () => {
    registered.push(
      definePlugin({
        name: "links",
        services: {
          workspaceLinks: async () => {
            throw new Error("links service down");
          },
        },
      }),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { workspaceLinks } = await import("../lib/plugins.ts");
      expect(await workspaceLinks(WORKSPACE, "owner")).toEqual([]);
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(/workspaceLinks/),
        expect.objectContaining({ message: "links service down" }),
      );
    } finally {
      logged.mockRestore();
    }
  });

  it("never marks a host's link as the current page", async () => {
    const { activeHref } = await import("../lib/nav.ts");
    const { workspaceNav } = await import("../lib/workspace-nav.ts");
    const nav = workspaceNav("acme", [{ label: "Help", href: "/w/acme/settings/help" }]);
    expect(activeHref("/w/acme/settings/help", nav)).toBe("/w/acme/settings/members");
  });
});
