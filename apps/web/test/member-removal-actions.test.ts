// Removing someone and leaving go through removeMember, in the action's own transaction, so their
// API keys, share links and invitations are revoked with the membership (packages/db tests that
// part against Postgres). The database and the request context are mocked here.
import { beforeEach, describe, expect, it, vi } from "vitest";

const WORKSPACE = { id: "11111111-1111-4111-8111-111111111111", slug: "acme" };
const ME = "22222222-2222-4222-8222-222222222222";
const THEM = "33333333-3333-4333-8333-333333333333";
const TX = { tx: true };
const roles = new Map<string, "owner" | "admin" | "member">();
const removed: [unknown, string][] = [];
const LOCKED = new Error("deadlock detected");
let locked = false;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("@backcast/db", () => ({
  memberRole: async (tx: unknown, userId: string) => {
    expect(tx).toBe(TX);
    return roles.get(userId) ?? null;
  },
  listMembers: async () => [{ userId: THEM, name: "Dana Lee", email: "dana@example.com" }],
  removeMember: async (tx: unknown, userId: string) => {
    if (locked) throw LOCKED;
    removed.push([tx, userId]);
    return { apiKeys: 2, shareLinks: 3, invitations: 0 };
  },
  retryDeadlock: (run: () => Promise<unknown>) => run(),
  isLockFailure: (error: unknown) => error === LOCKED,
  LastOwnerError: class extends Error {},
  AlreadyMemberError: class extends Error {},
  MEMBERSHIP_ROLES: ["owner", "admin", "member"],
  lockActiveBrandCount: vi.fn(),
}));
vi.mock("../lib/db.ts", () => ({ getDb: vi.fn(), getSystemDb: vi.fn() }));
vi.mock("../lib/session.ts", () => ({ requireUser: vi.fn() }));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async () => ({
    user: { id: ME },
    workspace: { ...WORKSPACE, name: "Acme", role: roles.get(ME) },
    workspaces: [],
  }),
  inWorkspace: async (_ctx: unknown, fn: (tx: unknown, role: string) => Promise<unknown>) =>
    fn(TX, roles.get(ME) ?? "member"),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  roles.clear();
  removed.length = 0;
  locked = false;
});

const action = async () =>
  (await import("../app/(app)/w/[slug]/settings/members/actions.ts")).removeFromWorkspace;

describe("removing a member", () => {
  it("removes them, and so revokes what they made, in the action's transaction", async () => {
    roles.set(ME, "owner").set(THEM, "admin");
    const remove = await action();
    expect(await remove("acme", THEM, {}, new FormData())).toEqual({
      done: "Dana Lee removed from this workspace.",
    });
    expect(removed).toEqual([[TX, THEM]]);
  });

  it("does the same for someone leaving", async () => {
    roles.set(ME, "member");
    const remove = await action();
    await expect(remove("acme", ME, {}, new FormData())).rejects.toThrow(/redirect:/);
    expect(removed).toEqual([[TX, ME]]);
  });

  it("says nothing was changed when a lock couldn't be had, removing or leaving", async () => {
    roles.set(ME, "owner").set(THEM, "admin");
    locked = true;
    const remove = await action();
    const nothing = { error: expect.stringMatching(/^Nothing was changed.*Try again\.$/) };
    expect(await remove("acme", THEM, {}, new FormData())).toEqual(nothing);
    // Never sent on as if they'd left.
    expect(await remove("acme", ME, {}, new FormData())).toEqual(nothing);
  });

  it("revokes nothing when the actor may not remove them", async () => {
    roles.set(ME, "admin").set(THEM, "owner");
    const remove = await action();
    expect(await remove("acme", THEM, {}, new FormData())).toEqual({
      error: "You can't remove this person.",
    });
    expect(removed).toEqual([]);
  });
});
