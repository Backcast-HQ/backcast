// A sync or a backfill someone starts carries the host's number for the workspace, asked then, so
// the worker holds it to the same limit as scheduled ones. The database and queue are mocked.
import { definePlugin, type BackcastPlugin, type HostServices } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
const WS = { id: "11111111-1111-4111-8111-111111111111", slug: "acme", role: "owner" };
const BRAND = "22222222-2222-4222-8222-222222222222";
const CONNECTION = "33333333-3333-4333-8333-333333333333";
const queueSync = vi.fn(async (..._args: unknown[]) => "job");
const queueBackfill = vi.fn(async (..._args: unknown[]) => "job");

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("@backcast/db", async (original) => ({
  ...(await original<object>()),
  queueSync,
  queueBackfill,
  getBrand: async () => ({ reportingTimeZone: "UTC" }),
  listBrandConnections: async () => [{ id: CONNECTION, name: "Example Ads" }],
  releaseLiveIdHold: async () => ({ outcome: "released", stream: "ads" }),
}));
vi.mock("../lib/jobs.ts", () => ({ getJobQueue: async () => "boss" }));
vi.mock("../lib/connections.ts", async (original) => ({
  ...(await original<object>()),
  syncBlocked: () => null,
}));
vi.mock("../lib/workspace.ts", () => ({
  requireWorkspace: async () => ({ user: { id: "me" }, workspace: WS }),
  inWorkspace: async (_ctx: unknown, fn: (tx: unknown, role: string) => unknown) => fn({}, "owner"),
}));

function host(syncConcurrency: NonNullable<HostServices["syncConcurrency"]>) {
  registered.push(definePlugin({ name: "host", services: { syncConcurrency } }));
}

/** Starts a sync, accepts held deletions and starts a backfill; the number each was queued with. */
async function start() {
  const actions = await import("../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts");
  const form = (more: Record<string, string> = {}) => {
    const f = new FormData();
    const all = { slug: WS.slug, brandId: BRAND, connectionId: CONNECTION, ...more };
    for (const [k, v] of Object.entries(all)) f.append(k, v);
    return f;
  };
  const day = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  expect(await actions.syncNow({}, form())).toMatchObject({
    done: expect.stringMatching(/^Sync queued/) as string,
  });
  expect(await actions.acceptLiveIdDeletions({}, form({ listingId: BRAND }))).toMatchObject({
    done: expect.stringMatching(/^Deletions accepted/) as string,
  });
  expect(await actions.backfillAction({}, form({ from: day, to: day }))).toMatchObject({
    done: expect.stringMatching(/^Backfill queued/) as string,
  });
  expect(queueSync).toHaveBeenCalledTimes(2);
  expect(queueBackfill).toHaveBeenCalledTimes(1);
  return [...queueSync.mock.calls, ...queueBackfill.mock.calls].map((args) => args[2]);
}

beforeEach(() => {
  vi.resetModules();
  registered.length = 0;
  queueSync.mockClear();
  queueBackfill.mockClear();
});

describe("a sync or backfill someone starts", () => {
  it("carries no number with no plugin", async () => {
    expect(await start()).toEqual([undefined, undefined, undefined]);
  }, 30_000);

  it("carries the host's number, asked by the workspace's id and slug", async () => {
    const asked = vi.fn(() => 6);
    host(asked);
    expect(await start()).toEqual([6, 6, 6]);
    expect(asked).toHaveBeenCalledWith({ id: WS.id, slug: WS.slug });
  });

  it("still starts, at the default, when the host's service throws", async () => {
    host(() => {
      throw new Error("private detail");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await start()).toEqual([2, 2, 2]);
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(/syncConcurrency service failed for acme/),
        "Error",
      );
    } finally {
      logged.mockRestore();
    }
  });
});
