// Sessions as a member in the worker (ADR 0030): the sweep tells the host of each end the store
// hands it, in batches, and logs a hook that fails; a plugin can end its own session here but not
// start one.
import type { OperateAsRecord } from "@backcast/db";
import type { OperateAsEvent } from "@backcast/plugin-api";
import { describe, expect, it } from "vitest";
import { sweepOperateAs, workerOperateAs } from "../src/operate-as.ts";

const record = (n: number): OperateAsRecord => ({
  sessionId: `s${n}`,
  workspaceId: "w",
  userId: "u",
  staff: { name: "Sam", email: "sam@example.com" },
  reason: "help",
  write: false,
  startedAt: new Date(0),
  expiresAt: new Date(1_800_000),
  endedAt: new Date(1_800_000),
});

function fakeStore(batches: OperateAsRecord[][]) {
  return {
    operateAs: {
      sweep: async () => batches.shift() ?? [],
      end: async (id: string, _reason: string, startedBy?: string) =>
        startedBy === "mine" ? { ...record(0), sessionId: id } : null,
      claimEndNotice: async (id: string) => ({ ...record(0), sessionId: id }),
    } as never,
  };
}

describe("sweepOperateAs", () => {
  it("tells the host of every ended session, batch after batch", async () => {
    const told: OperateAsEvent[] = [];
    const full = Array.from({ length: 100 }, (_, i) => record(i));
    const n = await sweepOperateAs({
      system: fakeStore([full, [record(100)]]),
      hook: (e) => void told.push(e),
      log: { error: () => undefined },
    });
    expect(n).toBe(101);
    expect(told).toHaveLength(101);
    expect(told[0]?.endedAt).toEqual(new Date(1_800_000));
  });

  it("logs a hook that fails, and carries on", async () => {
    const logged: unknown[] = [];
    const n = await sweepOperateAs({
      system: fakeStore([[record(1), record(2)]]),
      hook: () => Promise.reject(new Error("down")),
      log: { error: (msg, fields) => logged.push([msg, fields]) },
    });
    expect(n).toBe(2);
    expect(logged).toHaveLength(2);
  });
});

describe("workerOperateAs", () => {
  it("refuses to start a session, and ends only the plugin's own", async () => {
    const told: OperateAsEvent[] = [];
    const deps = {
      system: fakeStore([]),
      hook: (e: OperateAsEvent) => void told.push(e),
      log: { error: () => undefined },
    };
    await expect(workerOperateAs("mine", deps).operateAs({} as never)).rejects.toThrow(/web app/);
    expect(await workerOperateAs("mine", deps).endOperateAs("s9")).toBe(true);
    expect(await workerOperateAs("theirs", deps).endOperateAs("s9")).toBe(false);
    expect(told.map((e) => e.sessionId)).toEqual(["s9"]);
  });
});
