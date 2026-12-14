// A host's workspaceAccess service, through a fake plugin: a read-only workspace's actions answer
// with the host's message and change nothing, leaving still works, the banner has what to show,
// and a service that throws leaves the workspace usable. Membership and the plugin list are mocked.
import { definePlugin, type BackcastPlugin, type WorkspaceAccess } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceActionOptions } from "../lib/workspace-action.ts";

const registered: BackcastPlugin[] = [];
const WS = {
  acme: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
  beta: { id: "22222222-2222-4222-8222-222222222222", slug: "beta" },
  gone: {
    id: "33333333-3333-4333-8333-333333333333",
    slug: "gone",
    deleteAfter: new Date("2026-12-20T10:00:00Z"),
  },
} as const;
const required: string[] = [];

vi.mock("server-only", () => ({}));
// No operate-as session in these requests (test/operate-as.test.ts covers one).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("@backcast/db", () => ({ lockActiveBrandCount: vi.fn() }));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async (slug: keyof typeof WS) => {
    required.push(slug);
    return { user: { id: "me" }, workspace: { ...WS[slug], name: slug, role: "owner" } };
  },
}));

const READ_ONLY: WorkspaceAccess = {
  mode: "read_only",
  message: "This workspace is paused.",
  action: { label: "Resume", href: "https://host.example/resume" },
};

function host(
  access: (w: { id: string; slug: string }) => WorkspaceAccess | Promise<WorkspaceAccess>,
) {
  const asked = vi.fn(access);
  registered.push(definePlugin({ name: "access", services: { workspaceAccess: asked } }));
  return asked;
}

const form = (fields: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of fields) f.append(k, v);
  return f;
};

beforeEach(() => {
  vi.resetModules();
  registered.length = 0;
  required.length = 0;
});

async function wrap<A extends unknown[]>(options: WorkspaceActionOptions<A> = {}) {
  const { workspaceAction, asError } = await import("../lib/workspace-action.ts");
  const ran = vi.fn(async (..._args: A) => ({ done: true }) as { done?: boolean; error?: string });
  return { ran, action: workspaceAction(asError, ran, options) };
}

describe("server actions in a read-only workspace", () => {
  it("run as before with no plugin, asking only whether it's scheduled for deletion", async () => {
    const { ran, action } = await wrap();
    expect(await action("acme", {}, form([]))).toEqual({ done: true });
    expect(ran).toHaveBeenCalledOnce();
    // The workspace the action names, which the action reads itself anyway (cached per request).
    expect(required).toEqual(["acme"]);
  });

  it("refuse in a workspace scheduled for deletion, host or no host, unless allowed", async () => {
    const { ran, action } = await wrap();
    expect(await action("gone", {}, form([]))).toEqual({
      error: expect.stringContaining("scheduled for deletion on December 20, 2026"),
    });
    expect(ran).not.toHaveBeenCalled();
    // A slug in the form counts too.
    expect(await action("acme", {}, form([["slug", "gone"]]))).toMatchObject({
      error: expect.stringContaining("scheduled for deletion"),
    });
    // A Map posted where the form belongs is refused even with no host: it could name "gone".
    expect(await action(new Map([["slug", "gone"]]) as never, {}, form([]))).toMatchObject({
      error: expect.stringContaining("couldn't be checked"),
    });
    const cancel = await wrap<[string, object, FormData]>({ allowLocked: () => true });
    expect(await cancel.action("gone", {}, form([]))).toEqual({ done: true });
  });

  it("answer with the host's message and don't run", async () => {
    host((w) => (w.slug === "acme" ? READ_ONLY : { mode: "full" }));
    const { ran, action } = await wrap();
    expect(await action("acme", {}, form([]))).toEqual({ error: "This workspace is paused." });
    expect(await action({}, form([["slug", "acme"]]))).toEqual({
      error: "This workspace is paused.",
    });
    expect(ran).not.toHaveBeenCalled();
    expect(await action("beta", {}, form([]))).toEqual({ done: true });
  });

  it("can't be slipped past with a second slug in the form", async () => {
    host((w) => (w.slug === "acme" ? READ_ONLY : { mode: "full" }));
    const { ran, action } = await wrap();
    const sneaky = form([
      ["slug", "beta"],
      ["slug", "acme"],
    ]);
    expect(await action({}, sneaky)).toEqual({ error: "This workspace is paused." });
    expect(ran).not.toHaveBeenCalled();
  });

  it("asks the host about the workspace by id and slug", async () => {
    const asked = host(() => ({ mode: "full" }));
    const { workspaceAccess } = await import("../lib/workspace-access.ts");
    // The layout, the action guard and API routes all ask through this one function, under
    // React's cache: once per request. (Outside a request, as here, cache doesn't hold.)
    await workspaceAccess(WS.acme.id, WS.acme.slug);
    expect(asked).toHaveBeenCalledWith({ id: WS.acme.id, slug: WS.acme.slug });
  });

  it("refuse what they can't read a workspace from, with a host service set", async () => {
    host(() => ({ mode: "full" }));
    const { ran, action } = await wrap();
    const unchecked = { error: expect.stringMatching(/couldn't be checked/) };
    // No slug at all.
    expect(await action({}, form([]))).toEqual(unchecked);
    // A list or Map posted where a form belongs: the action's Object.fromEntries would still
    // find a slug the guard can't see.
    expect(await action({}, [["slug", "acme"]])).toEqual(unchecked);
    expect(await action({}, new Map([["slug", "acme"]]))).toEqual(unchecked);
    expect(await action("acme", new Map())).toEqual(unchecked);
    expect(ran).not.toHaveBeenCalled();
    expect(await action("acme", { draft: true }, 3, false)).toEqual({ done: true });
  });

  it("let a member leave", async () => {
    host(() => READ_ONLY);
    const { ran, action } = await wrap<[string, string]>({
      allowReadOnly: (ctx, _slug, userId) => userId === ctx.user.id,
    });
    expect(await action("acme", "me")).toEqual({ done: true });
    expect(await action("acme", "someone-else")).toEqual({ error: "This workspace is paused." });
    expect(ran).toHaveBeenCalledOnce();
  });

  it("stay usable when the host's service throws, and log it", async () => {
    host(() => {
      throw new Error("access service down");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { ran, action } = await wrap();
      expect(await action("acme", {}, form([]))).toEqual({ done: true });
      expect(ran).toHaveBeenCalledOnce();
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(/workspaceAccess service failed for acme/),
        expect.objectContaining({ message: "access service down" }),
      );
    } finally {
      logged.mockRestore();
    }
  });
});

describe("what the banner and API routes get", () => {
  it("is the host's message with its link, checked as safe", async () => {
    host(() => READ_ONLY);
    const { readOnly } = await import("../lib/workspace-access.ts");
    expect(await readOnly(WS.acme)).toEqual(READ_ONLY);
  });

  it("drops an unsafe link and fills in a missing message", async () => {
    host(() => ({
      mode: "read_only",
      message: "  ",
      action: { label: "Go", href: "javascript:alert(1)" },
    }));
    const { readOnly } = await import("../lib/workspace-access.ts");
    expect(await readOnly(WS.acme)).toEqual({
      mode: "read_only",
      message: "This workspace is read only.",
    });
  });

  it("is nothing for a full-access workspace, or an answer it doesn't understand", async () => {
    host((w) => (w.slug === "acme" ? { mode: "full" } : ({ mode: "paused" } as never)));
    const { readOnly } = await import("../lib/workspace-access.ts");
    expect(await readOnly(WS.acme)).toBeNull();
    expect(await readOnly(WS.beta)).toBeNull();
  });
});

describe("actionSlugs", () => {
  it("reads a bound first argument and every slug in a form", async () => {
    const { actionSlugs } = await import("../lib/workspace-action.ts");
    expect(actionSlugs(["acme", "brand", {}])).toEqual(["acme"]);
    expect(actionSlugs([{}, form([["slug", "acme"]])])).toEqual(["acme"]);
    expect(
      actionSlugs([
        form([
          ["slug", "a"],
          ["slug", "b"],
          ["slug", ""],
        ]),
      ]),
    ).toEqual(["a", "b"]);
    expect(actionSlugs([{}, form([])])).toEqual([]);
  });
});
