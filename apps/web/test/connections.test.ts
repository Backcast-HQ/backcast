import type { BrandConnection, StreamHealth } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  canManageConnections,
  completeThrough,
  connectionKind,
  connectionState,
  DOWN_REASONS,
  downConnections,
  firstSyncNote,
  formatInstant,
  healthFilter,
  healthHref,
  healthPage,
  inHealthFilter,
  shopifyReconnectHref,
  shopifyReconnectOpen,
  pageSlice,
  lastError,
  lastSynced,
  loginNote,
  getsConnectionAlerts,
  providerName,
  streamName,
  streamState,
  syncBlocked,
  syncErrorWords,
  tokenExpiryNote,
} from "../lib/connections.ts";

const stream = (over: Partial<StreamHealth> = {}): StreamHealth => ({
  stream: "orders",
  status: "ok",
  lastSuccessAt: "2026-12-01T06:00:00.000Z",
  completeThrough: "2026-11-30",
  consecutiveFailures: 0,
  lastError: null,
  lastErrorAt: null,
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

  it("shows sync times in the brand's zone", () => {
    expect(formatInstant("2026-12-01T06:00:00.000Z", "America/New_York", "en-US")).toBe(
      "Dec 1, 1:00 AM",
    );
  });
});

describe("health", () => {
  const failed = (at: string, code: StreamHealth["lastError"] = "platform_refused") =>
    stream({ status: "failing", lastError: code, lastErrorAt: at });

  it("finds the newest error across a connection's streams, or none", () => {
    expect(lastError(live)).toBeNull();
    expect(
      lastError({
        streams: [
          failed("2026-12-01T06:00:00.000Z", "access_denied"),
          { ...failed("2026-12-02T06:00:00.000Z"), stream: "refunds" },
        ],
      }),
    ).toEqual({ code: "platform_refused", at: "2026-12-02T06:00:00.000Z", stream: "refunds" });
  });

  it("words every stored error, never the platform's own text", () => {
    expect(syncErrorWords("no_login")).toMatch(/Sign in/);
    expect(syncErrorWords("held")).toMatch(/held back for review/);
    for (const provider of ["sheets", "csv"]) {
      expect(syncErrorWords("platform_refused", { provider, stream: "table_daily" })).toMatch(
        /50 MB, or 100,000 different rows in 90 days/,
      );
    }
  });

  it("says when every stream last synced, and the day all are complete through", () => {
    const older = stream({
      lastSuccessAt: "2026-11-30T06:00:00.000Z",
      completeThrough: "2026-11-29",
    });
    expect(lastSynced({ streams: [stream(), older] })).toBe("2026-11-30T06:00:00.000Z");
    expect(lastSynced({ streams: [stream(), stream({ lastSuccessAt: null })] })).toBeNull();
    expect(lastSynced({ streams: [] })).toBeNull();
    expect(completeThrough({ streams: [stream(), older] })).toBe("2026-11-29");
    // A snapshot stream never has a complete day, and doesn't hold the others back.
    expect(completeThrough({ streams: [stream(), stream({ completeThrough: null })] })).toBe(
      "2026-11-30",
    );
    expect(completeThrough({ streams: [] })).toBeNull();
  });

  it("links to a Health page, keeping the filter and leaving out the first page", () => {
    const path = "/w/acme/health";
    expect(healthHref(path, "all", 1)).toBe("/w/acme/health");
    expect(healthHref(path, "all", 3)).toBe("/w/acme/health?page=3");
    expect(healthHref(path, "failing", 1)).toBe("/w/acme/health?show=failing");
    expect(healthHref(path, "login", 2)).toBe("/w/acme/health?show=login&page=2");
  });

  it("filters connections by what they need", () => {
    expect(healthFilter("failing")).toBe("failing");
    expect(healthFilter("login")).toBe("login");
    // A repeated parameter counts by its first value, for the filter and the page alike.
    expect(healthFilter(["failing", "login"])).toBe("failing");
    expect(healthFilter(["nonsense", "failing"])).toBe("all");
    expect(healthFilter("nonsense")).toBe("all");
    expect(healthFilter(undefined)).toBe("all");
    expect(healthPage(undefined)).toBe(1);
    expect(healthPage("3")).toBe(3);
    expect(healthPage("0")).toBe(1);
    expect(healthPage("1.5")).toBe(1);
    expect(healthPage(["2"])).toBe(2);
    expect(healthPage(["no"])).toBe(1);
    expect(healthPage("-1")).toBe(1);
    expect(healthPage("abc")).toBe(1);
    expect(healthPage("")).toBe(1);
    expect(pageSlice([], 1)).toEqual({ page: 1, pages: 1, start: 0, items: [] });
    expect(pageSlice([], 4)).toEqual({ page: 1, pages: 1, start: 0, items: [] });
    const paged = pageSlice(["a", "b", "c", "d", "e"], 2, 2);
    expect(paged).toEqual({ page: 2, pages: 3, start: 2, items: ["c", "d"] });
    expect(pageSlice(["a"], 9, 2)).toEqual({ page: 1, pages: 1, start: 0, items: ["a"] });
    const failing = { ...live, streams: [failed("2026-12-01T06:00:00.000Z")] };
    const noLogin = { ...live, logins: { linked: 1, ok: 0, ready: 0 } };
    expect(inHealthFilter(failing, "failing")).toBe(true);
    expect(inHealthFilter(failing, "login")).toBe(false);
    expect(inHealthFilter(noLogin, "login")).toBe(true);
    expect(inHealthFilter(noLogin, "failing")).toBe(false);
    expect(inHealthFilter(live, "all")).toBe(true);
    expect(inHealthFilter(live, "failing")).toBe(false);
    // Paused comes first: a paused connection isn't asking for anything.
    expect(connectionKind({ ...failing, enabled: false })).toBe("paused");
  });

  it("can name the zone, for pages that mix brands' zones", () => {
    expect(
      formatInstant("2026-12-01T06:00:00.000Z", "America/New_York", "en-US", { zone: true }),
    ).toBe("Dec 1, 1:00 AM EST");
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

describe("downConnections", () => {
  const card = (over: Partial<BrandConnection> = {}): BrandConnection => ({
    id: "c1",
    provider: "google-ads",
    name: "Main",
    externalAccountId: "1",
    accountTimeZone: "UTC",
    accountCurrency: "USD",
    enabled: true,
    inReports: true,
    logins: { linked: 1, ok: 1, ready: 1 },
    streams: [stream()],
    ...over,
  });

  it("lists the connections the alert emails call down, and says why", () => {
    const down = downConnections([
      card(),
      card({ id: "c2", logins: { linked: 1, ok: 0, ready: 0 } }),
      card({ id: "c3", streams: [stream({ status: "failing", consecutiveFailures: 2 })] }),
      card({ id: "c4", streams: [stream({ status: "failing", consecutiveFailures: 1 })] }),
      card({ id: "c5", enabled: false, logins: { linked: 1, ok: 0, ready: 0 } }),
    ]);
    expect(down.map((d) => [d.id, d.reason])).toEqual([
      ["c2", "reauth"],
      ["c3", "failing"],
    ]);
    expect(DOWN_REASONS.reauth).toBe("needs someone to sign in again");
  });

  it("never treats a connection with no login at all (the demo's) as needing one or down", () => {
    const none = { linked: 0, ok: 0, ready: 0 };
    const loaded = card({ logins: none });
    expect(connectionKind(loaded)).toBe("loaded");
    expect(connectionState(loaded)).toEqual({ label: "Loaded", tone: "neutral" });
    expect(loginNote(loaded)).toBe(
      "No login is linked, so it doesn't sync. The data already loaded stays in reports.",
    );
    // Not even a stream still marked from before ADR 0010, on the card or the stream.
    const old = stream({ status: "reauth_required" });
    const stale = card({ logins: none, streams: [old] });
    expect(connectionKind(stale)).toBe("loaded");
    expect(connectionState(stale).label).toBe("Loaded");
    expect(streamState(old, { noLogin: true })).toEqual({ label: "Not syncing", tone: "neutral" });
    expect(streamState(old).label).toBe("Needs a login");
    // Nothing loaded yet, or left out of reports: the note claims no data in reports.
    const empty = card({ logins: none, streams: [] });
    expect(connectionKind(empty)).toBe("new");
    expect(loginNote(empty)).toBe("No login is linked, so it doesn't sync.");
    expect(loginNote(card({ logins: none, inReports: false }))).toBe(
      "No login is linked, so it doesn't sync.",
    );
    for (const c of [loaded, stale]) {
      expect(inHealthFilter(c, "login")).toBe(false);
      expect(inHealthFilter(c, "failing")).toBe(false);
    }
    expect(downConnections([loaded, stale])).toEqual([]);
    // A dead login still needs signing in again, and says so.
    const dead = card({ logins: { linked: 1, ok: 0, ready: 0 } });
    expect(connectionState(dead).label).toBe("Needs a login");
    expect(loginNote(dead)).toMatch(/needs signing in again/);
    expect(loginNote(card())).toBeNull();
    // A working connection still says it's syncing.
    expect(connectionState(card()).label).toBe("Syncing");
  });

  it("asks to reconnect a non-expiring Shopify sign-in until 2027-04-01", () => {
    expect(shopifyReconnectOpen(new Date("2027-03-31T23:59:59.000Z"))).toBe(true);
    expect(shopifyReconnectOpen(new Date("2027-04-01T00:00:00.000Z"))).toBe(false);
    expect(shopifyReconnectHref("/w/demo/b/brand", "acme.myshopify.com")).toBe(
      "/w/demo/b/brand/connections/new?provider=shopify&shop=acme.myshopify.com",
    );
    expect(shopifyReconnectHref("/w/demo/b/brand", "not a shop")).toBe(
      "/w/demo/b/brand/connections/new?provider=shopify",
    );
  });

  it("sends alerts to owners and admins only", () => {
    expect(getsConnectionAlerts("owner")).toBe(true);
    expect(getsConnectionAlerts("admin")).toBe(true);
    expect(getsConnectionAlerts("member")).toBe(false);
  });
});

describe("firstSyncNote", () => {
  const runs = new Set(["meta-ads"]);
  const fresh = { ...live, provider: "meta-ads", streams: [] };
  it("says the first sync starts on its own until the connection has synced", () => {
    expect(firstSyncNote(fresh, runs)).toBe(
      "Its first sync starts on its own within a few minutes.",
    );
    expect(firstSyncNote({ ...fresh, streams: [stream({ lastSuccessAt: null })] }, runs)).toBe(
      "Its first sync starts on its own within a few minutes.",
    );
    expect(firstSyncNote({ ...fresh, streams: [stream()] }, runs)).toBeNull();
  });

  it("says nothing when the worker wouldn't sync it", () => {
    expect(firstSyncNote({ ...fresh, enabled: false }, runs)).toBeNull();
    expect(firstSyncNote({ ...fresh, logins: { linked: 1, ok: 0, ready: 0 } }, runs)).toBeNull();
    expect(firstSyncNote({ ...fresh, logins: { linked: 0, ok: 0, ready: 0 } }, runs)).toBeNull();
    expect(firstSyncNote(fresh, new Set())).toBeNull();
    expect(
      firstSyncNote(
        { ...fresh, streams: [stream({ lastSuccessAt: null, status: "failing" })] },
        runs,
      ),
    ).toBeNull();
  });
});

describe("tokenExpiryNote", () => {
  const card = (over: Partial<BrandConnection> = {}) => ({
    logins: { linked: 1, ok: 1, ready: 1 },
    credentialsExpireAt: "2027-03-01T12:00:00.000Z",
    ...over,
  });
  const at = (iso: string) => new Date(iso);

  it("gives the date a pasted token expires, and warns within a week (ADR 0048)", () => {
    expect(tokenExpiryNote(card(), "Recharge", at("2027-01-01T00:00:00Z"), "UTC", "en-US")).toEqual(
      { text: "Its Recharge token expires on Mar 1, 2027.", soon: false },
    );
    const soon = tokenExpiryNote(card(), "Recharge", at("2027-02-23T00:00:00Z"), "UTC", "en-US");
    expect(soon?.soon).toBe(true);
    expect(soon?.text).toMatch(/^Its Recharge token expires on Mar 1, 2027, within a week\./);
    const past = tokenExpiryNote(card(), "Recharge", at("2027-03-02T00:00:00Z"), "UTC", "en-US");
    expect(past).toEqual({
      text: "Its Recharge token expired on Mar 1, 2027. Make a new one in Recharge and add it as a login.",
      soon: true,
    });
  });

  it("says nothing for a token that never expires, or when no login works", () => {
    const now = at("2027-02-28T00:00:00Z");
    expect(tokenExpiryNote(card({ credentialsExpireAt: null }), "Recharge", now, "UTC")).toBeNull();
    const { credentialsExpireAt: _, ...unsaid } = card();
    expect(tokenExpiryNote(unsaid, "Recharge", now, "UTC")).toBeNull();
    expect(
      tokenExpiryNote(card({ logins: { linked: 1, ok: 0, ready: 0 } }), "Recharge", now, "UTC"),
    ).toBeNull();
  });
});
