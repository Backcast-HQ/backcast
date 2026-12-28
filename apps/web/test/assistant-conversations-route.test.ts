// GET /api/assistant/conversations (ADR 0024, amended): who gets an answer. The session, the
// person's workspaces and the load are mocked; the load's own RLS is tested in assistant.test.ts.
import { NotAMemberError } from "@backcast/db";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const BRAND = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
let user: { id: string } | null = null;
const load = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("../lib/session.ts", () => ({ currentUser: async () => user }));
vi.mock("../lib/workspace.ts", () => ({
  myWorkspaces: async () => [{ id: "ws-1", slug: "acme" }],
  ssoMissing: async () => false,
}));
vi.mock("../lib/db.ts", () => ({ getDb: () => ({}) }));
vi.mock("../lib/assistant/panel.ts", () => ({
  loadConversations: (...args: unknown[]) => load(...args),
}));

const get = async (query: string) => {
  const { GET } = await import("../app/api/assistant/conversations/route.ts");
  return GET(new NextRequest(`http://localhost/api/assistant/conversations?${query}`));
};

beforeEach(() => {
  user = { id: "user-1" };
  load.mockReset();
});

describe("GET /api/assistant/conversations", () => {
  it("answers 401 to someone signed out, before reading anything", async () => {
    user = null;
    const res = await get(`slug=acme&brandId=${BRAND}`);
    expect(res.status).toBe(401);
    expect(load).not.toHaveBeenCalled();
  });

  it("answers 400 to a brand or conversation that isn't an id", async () => {
    expect((await get("slug=acme&brandId=nope")).status).toBe(400);
    expect((await get(`slug=acme&brandId=${BRAND}&c=nope`)).status).toBe(400);
    expect((await get(`brandId=${BRAND}`)).status).toBe(400);
    expect(load).not.toHaveBeenCalled();
  });

  it("answers 404 to a workspace that isn't the person's, a brand not in it, or a lost membership", async () => {
    expect((await get(`slug=other&brandId=${BRAND}`)).status).toBe(404);
    expect(load).not.toHaveBeenCalled();
    load.mockResolvedValueOnce(null);
    expect((await get(`slug=acme&brandId=${BRAND}`)).status).toBe(404);
    load.mockRejectedValueOnce(new NotAMemberError());
    expect((await get(`slug=acme&brandId=${BRAND}`)).status).toBe(404);
  });

  it("returns the person's conversations as the person, uncached", async () => {
    load.mockResolvedValueOnce({ conversations: [{ id: CONV, title: "Spend?" }], open: null });
    const res = await get(`slug=acme&brandId=${BRAND}&c=${CONV}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      conversations: [{ id: CONV, title: "Spend?" }],
      open: null,
    });
    expect(load).toHaveBeenCalledWith({}, "ws-1", "user-1", BRAND, CONV);
  });
});
