// A backfill a person asks for: which days each stream reads, in what pieces, and what it does to
// the stream's own state. Pure; the sync test reads a range through the database.
import { initialStreamState, nextState } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { runBackfill } from "../src/backfill-job.ts";
import { planRange, rangePieces } from "../src/backfill.ts";
import { rangeState, type SyncOutcome } from "../src/sync.ts";

const TODAY = "2026-12-15";
const day = { grain: "day" as const, reportingLagDays: 0, backfillDays: 365 };

describe("planRange", () => {
  it("reads the range as asked when it's within the stream's limits", () => {
    expect(planRange(day, TODAY, { from: "2026-09-01", to: "2026-09-30" })).toEqual({
      window: { from: "2026-09-01", to: "2026-09-30" },
      backfillDays: 106,
      before: "2026-10-01",
    });
  });

  it("goes no further back than twelve months or the stream's own limit", () => {
    expect(planRange(day, TODAY, { from: "2024-01-01", to: "2026-01-31" })?.window).toEqual({
      from: "2025-12-16",
      to: "2026-01-31",
    });
    const short = { ...day, backfillDays: 60 };
    expect(planRange(short, TODAY, { from: "2026-01-01", to: "2026-12-14" })?.window.from).toBe(
      "2026-10-17",
    );
    // Search Console keeps 16 months; a person's backfill still stops at twelve.
    const long = { ...day, backfillDays: 480 };
    expect(planRange(long, TODAY, { from: "2025-01-01", to: "2025-12-31" })?.window.from).toBe(
      "2025-12-16",
    );
  });

  it("stops at the last day the platform reports", () => {
    const lagged = { ...day, reportingLagDays: 3 };
    expect(planRange(lagged, TODAY, { from: "2026-12-01", to: "2026-12-14" })?.window.to).toBe(
      "2026-12-12",
    );
  });

  it("reads whole weeks and months, and leaves an unfinished one to the syncs", () => {
    const week = { ...day, grain: "week" as const };
    // 2026-11-04 is a Wednesday: the range widens to Monday 2026-11-02 through Sunday 2026-11-15.
    expect(planRange(week, TODAY, { from: "2026-11-04", to: "2026-11-11" })?.window).toEqual({
      from: "2026-11-02",
      to: "2026-11-15",
    });
    // The week of 2026-12-14 isn't over on the 15th.
    expect(planRange(week, TODAY, { from: "2026-12-01", to: "2026-12-14" })?.window.to).toBe(
      "2026-12-13",
    );
    const month = { ...day, grain: "month" as const };
    expect(planRange(month, TODAY, { from: "2026-02-10", to: "2026-02-11" })?.window).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });

  it("reads nothing of a snapshot stream, or of a range outside the limits", () => {
    expect(planRange({ ...day, grain: "snapshot" }, TODAY, { from: TODAY, to: TODAY })).toBeNull();
    expect(planRange(day, TODAY, { from: "2020-01-01", to: "2020-12-31" })).toBeNull();
    const month = { ...day, grain: "month" as const };
    expect(planRange(month, TODAY, { from: "2026-12-01", to: "2026-12-14" })).toBeNull();
  });
});

describe("rangePieces", () => {
  it("cuts a range into pieces of a chunk each, newest first", () => {
    expect(rangePieces({ from: "2026-01-01", to: "2026-03-01" })).toEqual([
      { from: "2026-01-31", to: "2026-03-01" },
      { from: "2026-01-01", to: "2026-01-30" },
    ]);
    expect(rangePieces({ from: "2026-01-01", to: "2026-01-01" })).toEqual([
      { from: "2026-01-01", to: "2026-01-01" },
    ]);
  });
});

describe("rangeState", () => {
  const before = nextState(null, {
    ok: true,
    window: { from: "2026-10-01", to: "2026-12-14" },
    cursor: "c1",
    at: "2026-12-15T06:00:00.000Z",
    full: true,
  });

  it("leaves the stream's state as it was when the range went through", () => {
    const after = { ...before, cursor: "other", backfilledFrom: "2026-01-01" };
    expect(rangeState(before, after)).toEqual(before);
    expect(rangeState(null, after)).toEqual(initialStreamState());
  });

  it("records a failure or a wait on the stream's own state", () => {
    const failed = rangeState(before, { ...before, status: "failing" });
    expect(failed).toMatchObject({ status: "failing", consecutiveFailures: 1, cursor: "c1" });
    expect(failed.backfilledFrom).toBe("2026-10-01");
    const waiting = rangeState(before, {
      ...before,
      status: "quota_exhausted",
      notBefore: "2026-12-16T00:00:00.000Z",
    });
    expect(waiting).toMatchObject({
      status: "quota_exhausted",
      notBefore: "2026-12-16T00:00:00.000Z",
      consecutiveFailures: 0,
    });
  });
});

describe("runBackfill", () => {
  const ok = (rows: number): SyncOutcome => ({
    runId: "r",
    streams: [{ stream: "s", status: "ok", rows, whRows: rows }],
  });
  const range = { from: "2026-01-01", to: "2026-03-31" };

  it("reads every piece, newest first, and counts the rows", async () => {
    const seen: string[] = [];
    const done = await runBackfill(range, new AbortController().signal, (piece) => {
      seen.push(piece.to);
      return Promise.resolve(ok(2));
    });
    expect(seen).toEqual(["2026-03-31", "2026-03-01", "2026-01-30"]);
    expect(done).toEqual({ rows: 6 });
  });

  it("stops at the first piece that fails, or that the sync skips", async () => {
    let calls = 0;
    const failing = await runBackfill(range, new AbortController().signal, () => {
      calls++;
      return Promise.resolve({
        runId: "r",
        streams: [{ stream: "s", status: "failing", rows: 0, whRows: 0, error: "x" }],
      });
    });
    expect(failing).toEqual({ stopped: "failed", rows: 0 });
    expect(calls).toBe(1);
    const skipped = await runBackfill(range, new AbortController().signal, () =>
      Promise.resolve({ skipped: "connection is disabled" }),
    );
    expect(skipped).toEqual({ stopped: "skipped", rows: 0 });
  });

  it("hands back the days left when time runs out, with the piece it cut short", async () => {
    // Cut off in a piece's last stream: the sync returns, failing or not, and isn't thrown.
    const second = new AbortController();
    let calls = 0;
    const done = await runBackfill(range, second.signal, () => {
      calls++;
      if (calls === 1) return Promise.resolve(ok(2));
      second.abort();
      return Promise.resolve({
        runId: "r",
        streams: [{ stream: "s", status: "failing", rows: 1, whRows: 1, error: "aborted" }],
      });
    });
    expect(done).toEqual({
      stopped: "out_of_time",
      left: { from: "2026-01-01", to: "2026-03-01" },
      rows: 3,
    });
    const during = new AbortController();
    const cut = await runBackfill(range, during.signal, () => {
      during.abort();
      return Promise.reject(new Error("aborted"));
    });
    expect(cut).toEqual({
      stopped: "out_of_time",
      left: { from: "2026-01-01", to: "2026-03-31" },
      rows: 0,
    });
    await expect(
      runBackfill(range, new AbortController().signal, () => Promise.reject(new Error("db down"))),
    ).rejects.toThrow("db down");
  });
});
