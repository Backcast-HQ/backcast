import type { StreamHealth } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  canManageConnections,
  connectionState,
  formatInstant,
  providerName,
  streamName,
  streamState,
  syncBlocked,
} from "../lib/connections.ts";

const stream = (over: Partial<StreamHealth> = {}): StreamHealth => ({
  stream: "orders",
  status: "ok",
  lastSuccessAt: "2026-12-01T06:00:00.000Z",
  completeThrough: "2026-11-30",
  consecutiveFailures: 0,
  ...over,
});
const live = { enabled: true, logins: { linked: 1, ok: 1, ready: 1 }, streams: [stream()] };

describe("connections wording", () => {
  it("lets owners and admins change connections, not members", () => {
    expect(canManageConnections("owner")).toBe(true);
    expect(canManageConnections("admin")).toBe(true);
    expect(canManageConnections("member")).toBe(false);
  });

  it("names providers and streams for people", () => {
    expect(providerName("google-ads")).toBe("Google Ads");
    expect(providerName("something-new")).toBe("something-new");
    expect(streamName("campaign_performance_daily")).toBe("Campaign performance daily");
  });

  it("says what matters most about a connection first", () => {
    expect(connectionState(live)).toEqual({ label: "Syncing", tone: "success" });
    expect(
      connectionState({ ...live, enabled: false, logins: { linked: 0, ok: 0, ready: 0 } }).label,
    ).toBe("Paused");
    expect(connectionState({ ...live, logins: { linked: 2, ok: 0, ready: 0 } }).label).toBe(
      "Needs a login",
    );
    expect(connectionState({ ...live, logins: { linked: 0, ok: 0, ready: 0 } }).label).toBe(
      "Needs a login",
    );
    // A stream from before ADR 0010 may still say so itself.
    expect(
      connectionState({ ...live, streams: [stream(), stream({ status: "reauth_required" })] })
        .label,
    ).toBe("Needs a login");
    expect(
      connectionState({ ...live, streams: [stream(), stream({ status: "failing" })] }),
    ).toEqual({ label: "Failing", tone: "danger" });
    expect(
      connectionState({ ...live, streams: [stream({ status: "quota_exhausted" })] }).label,
    ).toBe("Waiting for quota");
    expect(connectionState({ ...live, streams: [] }).label).toBe("Not synced yet");
    expect(connectionState({ ...live, streams: [stream({ lastSuccessAt: null })] }).label).toBe(
      "Not synced yet",
    );
  });

  it("words each stream, never by color alone", () => {
    expect(streamState(stream())).toEqual({ label: "Up to date", tone: "success" });
    expect(streamState(stream({ lastSuccessAt: null })).label).toBe("Not synced yet");
    expect(streamState(stream({ status: "failing" })).label).toBe("Failing");
  });

  it("shows sync times in the client's zone", () => {
    expect(formatInstant("2026-12-01T06:00:00.000Z", "America/New_York", "en-US")).toBe(
      "Dec 1, 1:00 AM",
    );
  });
});

describe("syncBlocked", () => {
  const runs = new Set(["klaviyo"]);
  const ready = { provider: "klaviyo", enabled: true, logins: { linked: 1, ok: 1, ready: 1 } };

  it("lets a sync through only where the worker would run it", () => {
    expect(syncBlocked(ready, runs)).toBeNull();
    expect(syncBlocked({ ...ready, provider: "csv" }, runs)).toMatch(/doesn't sync/);
    expect(syncBlocked({ ...ready, enabled: false }, runs)).toMatch(/Load new data/);
    expect(syncBlocked({ ...ready, logins: { linked: 1, ok: 0, ready: 0 } }, runs)).toMatch(
      /working login/,
    );
    expect(syncBlocked({ ...ready, logins: { linked: 1, ok: 1, ready: 0 } }, runs)).toMatch(
      /waiting to retry/,
    );
  });
});
