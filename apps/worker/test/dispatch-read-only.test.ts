// A host's read-only workspaces get no scheduled syncs, and don't take the turns of workspaces that
// can sync. The due query and the queue are faked; the query's own skip is tested in packages/db.
import type { DueSync, DueSyncOptions } from "@backcast/db";
import type { PgBoss } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

const queued: { workspaceId: string; connectionId: string }[] = [];
vi.mock("@backcast/db", () => ({
  queueSync: async (_boss: unknown, sync: { workspaceId: string; connectionId: string }) => {
    queued.push(sync);
    return `job-${sync.connectionId}`;
  },
}));

const { dispatch } = await import("../src/dispatch.ts");

/** Two due connections per workspace; `limit` cuts the list like the real query. */
function fakeSystem(workspaces: string[], limit = 100) {
  const asked: DueSyncOptions[] = [];
  return {
    asked,
    system: {
      dueSyncs: async (opts: DueSyncOptions): Promise<DueSync[]> => {
        asked.push(opts);
        const skip = new Set(opts.skipWorkspaces ?? []);
        return workspaces
          .filter((w) => !skip.has(w))
          .flatMap((w) =>
            [1, 2].map((n) => ({ workspaceId: w, workspaceSlug: w, connectionId: `${w}-${n}` })),
          )
          .slice(0, limit);
      },
    },
  };
}

const log = { info: vi.fn(), warn: vi.fn() };
const boss = {} as PgBoss;

beforeEach(() => {
  queued.length = 0;
  log.info.mockClear();
  log.warn.mockClear();
});

describe("dispatching with read-only workspaces", () => {
  it("queues everything due without a host service, asking once", async () => {
    const { system, asked } = fakeSystem(["a", "b"]);
    expect(await dispatch({ boss, system, providers: ["p"], log })).toBe(4);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toHaveProperty("skipWorkspaces");
  });

  it("skips a read-only workspace's syncs and gives its turns to others", async () => {
    // With a limit of two, the read-only workspace's connections would fill the whole pass.
    const { system, asked } = fakeSystem(["stuck", "b"], 2);
    const readOnly = vi.fn(async (w: { id: string; slug: string }) => w.id === "stuck");
    expect(await dispatch({ boss, system, providers: ["p"], log, readOnly })).toBe(2);
    expect(queued.map((q) => q.connectionId)).toEqual(["b-1", "b-2"]);
    expect(asked.at(-1)?.skipWorkspaces).toEqual(["stuck"]);
    // Each workspace is asked about once per dispatch.
    expect(readOnly.mock.calls.map(([w]) => w)).toEqual([
      { id: "stuck", slug: "stuck" },
      { id: "b", slug: "b" },
    ]);
  });

  it("queues nothing it hasn't asked about when read-only workspaces outlast the rounds", async () => {
    // Each pass holds one workspace (limit 2), and every workspace but the last is read only.
    const names = Array.from({ length: 10 }, (_, i) => `w${i}`);
    const { system } = fakeSystem(names, 2);
    const readOnly = vi.fn(async (w: { id: string }) => w.id !== "w9");
    expect(await dispatch({ boss, system, providers: ["p"], log, readOnly })).toBe(0);
    expect(queued).toEqual([]);
  });

  it("syncs a workspace whose host check throws, and logs it", async () => {
    const { system } = fakeSystem(["a"]);
    const readOnly = async () => {
      throw new Error("access service down");
    };
    expect(await dispatch({ boss, system, providers: ["p"], log, readOnly })).toBe(2);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringMatching(/workspaceAccess failed/),
      expect.objectContaining({ workspaceId: "a" }),
    );
  });
});
