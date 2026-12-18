// Sessions as a member in the worker (ADR 0030): the sweep tells the host of each end the store
// hands it, in batches, and logs a hook that fails; a plugin can start a session here, on the same
// host and with the same checks as in the web app, and end its own.
import type * as Db from "@backcast/db";
import type { OperateAsRecord, OperateAsRequest, StartedOperateAs } from "@backcast/db";
import type { OperateAsEvent } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOperateAs, workerOperateAs } from "../src/operate-as.ts";

// The database's own start is tested in packages/db; here it records what it was asked.
const started: { startedBy: string; request: OperateAsRequest }[] = [];
vi.mock("@backcast/db", async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  startOperateAs: async (
    _tx: unknown,
    startedBy: string,
    request: OperateAsRequest,
  ): Promise<StartedOperateAs> => {
    started.push({ startedBy, request });
    return {
      ...record(started.length),
      workspaceId: request.workspaceId,
      userId: request.userId,
      write: request.write === true,
      endedAt: null,
      workspaceSlug: "acme",
      linkToken: "T".repeat(43),
      linkExpiresAt: new Date(120_000),
    };
  },
}));

function record(n: number): OperateAsRecord {
  return {
    sessionId: `s${n}`,
    workspaceId: "w",
    userId: "u",
    staff: { name: "Sam", email: "sam@example.com" },
    reason: "help",
    write: false,
    startedAt: new Date(0),
    expiresAt: new Date(1_800_000),
    endedAt: new Date(1_800_000),
  };
}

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

const WS = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000002";
const START: OperateAsRequest = {
  workspaceId: WS,
  userId: USER,
  staff: { name: "Sam Support", email: "sam@support.example" },
  reason: "Ticket 42",
};

describe("workerOperateAs", () => {
  const ended: [string, string][] = [];
  const told: OperateAsEvent[] = [];
  const tenant = {
    withWorkspace: async <T>(id: string, fn: (tx: never) => Promise<T>) => {
      expect(id).toBe(WS);
      return fn(undefined as never);
    },
  };
  function deps(env: Record<string, string>, hook?: (e: OperateAsEvent) => void | Promise<void>) {
    const store = fakeStore([]);
    const end = store.operateAs as { end: (id: string, reason: string, by?: string) => unknown };
    const original = end.end;
    end.end = (id, reason, by) => {
      ended.push([id, reason]);
      return original(id, reason, by);
    };
    return {
      system: store,
      tenant,
      env,
      hook: hook ?? ((e: OperateAsEvent) => void told.push(e)),
      log: { error: () => undefined },
    };
  }

  beforeEach(() => {
    started.length = 0;
    ended.length = 0;
    told.length = 0;
  });

  it("starts a session on the install's host and tells the host before returning the link", async () => {
    const link = await workerOperateAs(
      "mine",
      deps({ BACKCAST_BASE_URL: "https://backcast.example.com" }),
    ).operateAs(START);
    expect(link.url).toBe(`https://backcast.example.com/operate-as/${"T".repeat(43)}`);
    expect(link.linkExpiresAt).toEqual(new Date(120_000));
    expect(started).toEqual([{ startedBy: "mine", request: expect.objectContaining(START) }]);
    expect(told).toEqual([
      expect.objectContaining({ sessionId: link.sessionId, workspaceId: WS, endedAt: null }),
    ]);
  });

  it("puts the link on the workspace's own host with workspace subdomains", async () => {
    const link = await workerOperateAs(
      "mine",
      deps({
        BACKCAST_BASE_URL: "https://app.example.com",
        BACKCAST_WORKSPACE_DOMAIN: "example.com",
      }),
    ).operateAs(START);
    expect(link.url).toMatch(/^https:\/\/acme\.example\.com\/operate-as\//);
  });

  it("refuses, recording nothing, with no address, plain http or a bad request", async () => {
    for (const base of ["", "http://backcast.lan", "http://203.0.113.9:3000"]) {
      await expect(
        workerOperateAs("mine", deps({ BACKCAST_BASE_URL: base })).operateAs(START),
        base,
      ).rejects.toThrow(/BACKCAST_BASE_URL|https/);
    }
    const https = deps({ BACKCAST_BASE_URL: "https://backcast.example.com" });
    await expect(
      workerOperateAs("mine", https).operateAs({ ...START, ttlMinutes: 31 }),
    ).rejects.toThrow(/ttlMinutes/);
    await expect(
      workerOperateAs("mine", {
        ...deps({
          BACKCAST_BASE_URL: "https://app.example.com",
          BACKCAST_WORKSPACE_DOMAIN: "other.com",
        }),
      }).operateAs(START),
    ).rejects.toThrow(/directly under/);
    await expect(
      workerOperateAs("mine", { ...https, system: undefined }).operateAs(START),
    ).rejects.toThrow(/DATABASE_SYSTEM_URL/);
    expect(started).toEqual([]);
    expect(told).toEqual([]);
  });

  it("works over plain http on localhost", async () => {
    const link = await workerOperateAs(
      "mine",
      deps({ BACKCAST_BASE_URL: "http://localhost:3000" }),
    ).operateAs(START);
    expect(link.url).toMatch(/^http:\/\/localhost:3000\/operate-as\//);
  });

  it("ends the session and returns no link when the host's hook fails", async () => {
    const failing = deps({ BACKCAST_BASE_URL: "https://backcast.example.com" }, () => {
      throw new Error("host down");
    });
    await expect(workerOperateAs("mine", failing).operateAs(START)).rejects.toThrow(
      /session was ended/,
    );
    expect(started).toHaveLength(1);
    expect(ended).toEqual([["s1", "hook_failed"]]);
  });

  it("starts one without the system role when there's no hook to fail", async () => {
    const d = { ...deps({ BACKCAST_BASE_URL: "https://backcast.example.com" }), system: undefined };
    const link = await workerOperateAs("mine", { ...d, hook: undefined }).operateAs(START);
    expect(link.url).toMatch(/^https:\/\/backcast\.example\.com\/operate-as\//);
  });

  it("asks the host's write check only for a session that can make changes", async () => {
    const asked: unknown[] = [];
    const d = {
      ...deps({ BACKCAST_BASE_URL: "https://backcast.example.com" }),
      allowWrite: (check: unknown) => {
        asked.push(check);
        return true;
      },
    };
    await workerOperateAs("mine", d).operateAs(START);
    expect(asked).toEqual([]);
    const link = await workerOperateAs("mine", d).operateAs({ ...START, write: true });
    expect(asked).toEqual([
      // The fake start records its own staff; the check gets the recorded session's.
      { sessionId: link.sessionId, workspaceId: WS, userId: USER, staff: record(0).staff },
    ]);
    expect(told.map((e) => e.write)).toEqual([false, true]);
    expect(ended).toEqual([]);
  });

  it("ends a session that can make changes when the host's write check says no or fails", async () => {
    const base = deps({ BACKCAST_BASE_URL: "https://backcast.example.com" });
    await expect(
      workerOperateAs("mine", { ...base, allowWrite: () => false }).operateAs({
        ...START,
        write: true,
      }),
    ).rejects.toThrow(/didn't allow a session that can make changes/);
    await expect(
      workerOperateAs("mine", {
        ...base,
        allowWrite: () => Promise.reject(new Error("grants down")),
      }).operateAs({ ...START, write: true }),
    ).rejects.toThrow(/allowOperateAsWrite failed/);
    expect(started).toHaveLength(2);
    expect(ended).toEqual([
      ["s1", "hook_failed"],
      ["s2", "hook_failed"],
    ]);
    // Refused before the host heard of the start.
    expect(told).toEqual([]);
  });

  it("needs the system role to start a session the write check could refuse", async () => {
    const d = {
      ...deps({ BACKCAST_BASE_URL: "https://backcast.example.com" }),
      system: undefined,
      hook: undefined,
      allowWrite: () => true,
    };
    await expect(workerOperateAs("mine", d).operateAs({ ...START, write: true })).rejects.toThrow(
      /DATABASE_SYSTEM_URL/,
    );
    // A read-only one never asks, so it doesn't need it.
    await expect(workerOperateAs("mine", d).operateAs(START)).resolves.toBeTruthy();
    expect(started).toHaveLength(1);
  });

  it("ends only the plugin's own session", async () => {
    const d = deps({ BACKCAST_BASE_URL: "https://backcast.example.com" });
    expect(await workerOperateAs("mine", d).endOperateAs("s9")).toBe(true);
    expect(await workerOperateAs("theirs", d).endOperateAs("s9")).toBe(false);
    expect(told.map((e) => e.sessionId)).toEqual(["s9"]);
  });
});
