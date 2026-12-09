import { describe, expect, it } from "vitest";
import { clientFreshness, streamFreshness, type StreamFreshnessInput } from "../src/index.ts";

// 2026-03-10 15:00 UTC is 11:00 in New York (daylight time) and 2026-03-11 02:00 in Sydney.
const now = new Date("2026-03-10T15:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

const stream = (over: Partial<StreamFreshnessInput> = {}): StreamFreshnessInput => ({
  stream: "google-ads/ad_performance_daily",
  timeZone: "America/New_York",
  reportingLagDays: 0,
  lastSuccessAt: hoursAgo(3),
  syncedThrough: "2026-03-10",
  ...over,
});

describe("streamFreshness", () => {
  it("is fresh after a recent sync that covers yesterday", () => {
    expect(streamFreshness(stream({ syncedThrough: "2026-03-09" }), now)).toEqual({
      stream: "google-ads/ad_performance_daily",
      status: "fresh",
      reasons: [],
      expectedThrough: "2026-03-09",
      syncedThrough: "2026-03-09",
      daysBehind: 0,
      hoursSinceSuccess: 3,
    });
  });

  it("expects yesterday in the stream's own time zone", () => {
    const sydney = streamFreshness(
      stream({ timeZone: "Australia/Sydney", syncedThrough: "2026-03-09" }),
      now,
    );
    expect(sydney.expectedThrough).toBe("2026-03-10");
    expect(sydney).toMatchObject({ status: "late", reasons: ["data_behind"], daysBehind: 1 });
  });

  it("allows for the source's reporting lag", () => {
    const gsc = stream({
      stream: "gsc/search_performance_daily",
      reportingLagDays: 3,
      syncedThrough: "2026-03-06",
    });
    expect(streamFreshness(gsc, now)).toMatchObject({
      status: "fresh",
      expectedThrough: "2026-03-06",
    });
  });

  it("is late when the sync is overdue, and stale after three days", () => {
    expect(streamFreshness(stream({ lastSuccessAt: hoursAgo(25.9) }), now).status).toBe("fresh");
    expect(streamFreshness(stream({ lastSuccessAt: hoursAgo(26) }), now)).toMatchObject({
      status: "late",
      reasons: ["sync_overdue"],
    });
    expect(streamFreshness(stream({ lastSuccessAt: hoursAgo(72) }), now).status).toBe("stale");
  });

  it("is late a day behind and stale three days behind, however recent the sync", () => {
    expect(streamFreshness(stream({ syncedThrough: "2026-03-08" }), now).status).toBe("late");
    expect(streamFreshness(stream({ syncedThrough: "2026-03-07" }), now).status).toBe("late");
    expect(streamFreshness(stream({ syncedThrough: "2026-03-06" }), now)).toMatchObject({
      status: "stale",
      reasons: ["data_behind"],
      daysBehind: 3,
    });
  });

  it("reports both reasons when both apply", () => {
    const both = streamFreshness(
      stream({ lastSuccessAt: hoursAgo(80), syncedThrough: "2026-03-01" }),
      now,
    );
    expect(both).toMatchObject({
      status: "stale",
      reasons: ["sync_overdue", "data_behind"],
      daysBehind: 8,
    });
  });

  it("is never synced without a successful sync", () => {
    expect(
      streamFreshness(stream({ lastSuccessAt: null, syncedThrough: null }), now),
    ).toMatchObject({
      status: "never_synced",
      reasons: ["no_successful_sync"],
      daysBehind: null,
    });
  });

  it("takes a stricter policy", () => {
    const strict = { lateAfterHours: 2, staleAfterHours: 6, lateAfterDays: 1, staleAfterDays: 2 };
    expect(streamFreshness(stream(), now, strict)).toMatchObject({
      status: "late",
      reasons: ["sync_overdue"],
    });
  });
});

describe("clientFreshness", () => {
  it("takes the worst stream and lists streams worst first", () => {
    const result = clientFreshness(
      [
        stream({ stream: "shopify/orders", syncedThrough: "2026-03-09" }),
        stream({
          stream: "meta-ads/ad_performance_daily",
          lastSuccessAt: hoursAgo(100),
          syncedThrough: "2026-03-06",
        }),
        stream({
          stream: "klaviyo/email_performance_daily",
          lastSuccessAt: hoursAgo(30),
          syncedThrough: "2026-03-09",
        }),
      ],
      now,
    );
    expect(result.status).toBe("stale");
    expect(result.streams.map((s) => [s.stream, s.status])).toEqual([
      ["meta-ads/ad_performance_daily", "stale"],
      ["klaviyo/email_performance_daily", "late"],
      ["shopify/orders", "fresh"],
    ]);
    expect(result.completeThrough).toBe("2026-03-06");
  });

  it("claims no complete day while any stream has never synced", () => {
    const result = clientFreshness(
      [
        stream(),
        stream({ stream: "ga4/web_sessions_daily", lastSuccessAt: null, syncedThrough: null }),
      ],
      now,
    );
    expect(result).toMatchObject({ status: "never_synced", completeThrough: null });
  });

  it("treats a client with no streams as never synced", () => {
    expect(clientFreshness([], now)).toEqual({
      status: "never_synced",
      completeThrough: null,
      streams: [],
    });
  });
});
