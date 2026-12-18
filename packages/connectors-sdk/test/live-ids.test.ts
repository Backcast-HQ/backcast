// The runner's live-id pass (ADR 0041): it stages ids in batches and reconciles only a listing that
// ended cleanly. An error, a bad id or an abort mid-listing deletes nothing, and so does a held pass.
import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  defineStream,
  initialStreamState,
  LIVE_IDS_BATCH,
  PermanentError,
  runLiveIds,
  TransientError,
  type ConnectorDefinition,
  type StreamDefinition,
} from "../src/index.ts";
import { fakeAdsConnector, MemoryDestination, testContext } from "../src/testing/index.ts";

const deal = z.object({ date: z.string(), dealId: z.string() });
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

const dealsStream = (list: () => AsyncIterable<string>): StreamDefinition =>
  defineStream({
    name: "deals",
    grain: "record",
    timeZone: "utc",
    restateBy: "dealId",
    restatementWindowDays: 30,
    rowSchema: deal,
    key: ["dealId"],
    read: async () => ({ rows: [], cursor: null }),
    liveIds: { everyHours: 168, list },
  });
const ctx = (signal?: AbortSignal) => ({
  ...testContext({ config: {}, credentials: {}, http: async () => new Response() }),
  ...(signal ? { signal } : {}),
});
const landed = async (n: number) => {
  const dest = new MemoryDestination();
  await dest.replaceGroups(
    "conn_test",
    "deals",
    "dealId",
    ids(n),
    ids(n).map((dealId) => ({ date: "2026-12-01", dealId }) as never),
  );
  return dest;
};
const held = (dest: MemoryDestination) => dest.rows("conn_test", "deals").length;
const run = (stream: StreamDefinition, dest: MemoryDestination, signal?: AbortSignal) =>
  runLiveIds(
    { ...fakeAdsConnector, streams: [stream] } as ConnectorDefinition,
    "deals",
    ctx(signal),
    dest,
    {
      state: initialStreamState(),
      now: () => "2026-12-10T12:00:00Z",
      sleep: async () => {},
    },
  );
async function* yielding(values: readonly string[], then?: () => never) {
  for (const v of values) yield v;
  if (then) then();
}

describe("runLiveIds", () => {
  it("stages the listing in batches and deletes what it left out", async () => {
    const dest = await landed(20);
    const staged: number[] = [];
    const stage = dest.stageLiveIds.bind(dest);
    dest.stageLiveIds = async (id, batch) => {
      staged.push(batch.length);
      return stage(id, batch);
    };
    const many = [...ids(19), ...Array.from({ length: LIVE_IDS_BATCH }, (_, i) => `x${i}`)];
    const result = await run(
      dealsStream(() => yielding(many)),
      dest,
    );
    expect(result.error).toBeUndefined();
    expect(result.outcome).toEqual({
      held: false,
      listed: many.length,
      heldGroups: 20,
      deleted: 1,
    });
    expect(staged).toEqual([LIVE_IDS_BATCH, 19]);
    expect(held(dest)).toBe(19);
    expect(result.state.liveIdsTriedAt).toBe("2026-12-10T12:00:00Z");
    expect(result.state.liveIdsAt).toBe("2026-12-10T12:00:00Z");
  });

  it("deletes nothing when the platform fails mid-listing", async () => {
    const dest = await landed(20);
    let begun = "";
    const begin = dest.beginLiveIds.bind(dest);
    dest.beginLiveIds = async (...args) => (begun = await begin(...args));
    const result = await run(
      dealsStream(() =>
        yielding(ids(5), () => {
          throw new PermanentError("the platform refused page 2");
        }),
      ),
      dest,
    );
    expect(result.error).toBeInstanceOf(PermanentError);
    expect(result.outcome).toBeUndefined();
    expect(held(dest)).toBe(20);
    expect(dest.listing(begun)).toBeUndefined();
    // Tried, not finished: retried a day later, not every hour.
    expect(result.state.liveIdsTriedAt).toBe("2026-12-10T12:00:00Z");
    expect(result.state.liveIdsAt).toBeNull();
  });

  it("deletes nothing on a bad id", async () => {
    const dest = await landed(20);
    for (const bad of ["", "x".repeat(1001), 42 as unknown as string]) {
      const result = await run(
        dealsStream(() => yielding([...ids(19), bad])),
        dest,
      );
      expect(result.error).toBeInstanceOf(PermanentError);
      expect(held(dest)).toBe(20);
    }
  });

  it("deletes nothing when the job is stopped mid-listing", async () => {
    const dest = await landed(20);
    const stop = new AbortController();
    const result = await run(
      dealsStream(async function* () {
        yield* ids(10);
        stop.abort();
        yield* ids(19).slice(10);
      }),
      dest,
      stop.signal,
    );
    expect(result.error).toBeDefined();
    expect(held(dest)).toBe(20);
  });

  it("starts a new listing from the start after a transient error", async () => {
    const dest = await landed(20);
    let calls = 0;
    const result = await run(
      dealsStream(() => {
        calls++;
        return calls === 1
          ? yielding(ids(3), () => {
              throw new TransientError("socket hang up");
            })
          : yielding(ids(19));
      }),
      dest,
    );
    expect(calls).toBe(2);
    expect(result.outcome).toMatchObject({ held: false, listed: 19, deleted: 1 });
  });

  it("deletes nothing when the pass is held, and still counts it as finished", async () => {
    const dest = await landed(20);
    const result = await run(
      dealsStream(() => yielding([])),
      dest,
    );
    expect(result.error).toBeUndefined();
    expect(result.outcome).toMatchObject({ held: expect.any(String), missing: 20 });
    expect(held(dest)).toBe(20);
    expect(result.state.liveIdsAt).toBe("2026-12-10T12:00:00Z");
  });
});
