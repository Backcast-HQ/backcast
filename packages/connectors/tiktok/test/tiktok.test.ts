// The organic TikTok connector's reads, on the hand-built recordings: UTC days from the Accounts
// API, tier rules deciding null against 0, the follower change worked out only between two days
// TikTok returned, posts listed 20 a request and then only newer ones, the follower total filling
// past snapshot days with today's lifetime levels, reach for the tiers that get it, and the account
// holder's tokens. Every id and number is made up.
import {
  AccessDeniedError,
  discoverAccounts,
  RateLimitedError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  connector,
  exchangeAuthCode,
  postFormat,
  postText,
  refreshAccessToken,
  tierOf,
  type AccountDayRow,
  type FollowersRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { replayTikTok, type TikTokRecording } from "./replay.ts";

const A = "-000aDemoOpenIdForTests0000000001";
const B = "-000aDemoOpenIdForTests0000000002";
const all = recordings as TikTokRecording[];
const credentials = (openId = A) => ({
  appId: "demo-tiktok-app-id",
  appSecret: "demo-tiktok-app-secret",
  refreshToken: "demo-tt-refresh-token",
  accessToken: "demo-tt-access-token",
  openId,
});

const ctx = (account = A, http = replayTikTok(all)) =>
  testContext({ config: { businessId: account }, credentials: credentials(account), http });

function watching(http: (req: Request) => Promise<Response>) {
  const seen: Request[] = [];
  return {
    seen,
    http: (req: Request) => {
      seen.push(req.clone());
      return http(req);
    },
  };
}

async function read<Row>(
  stream: string,
  window: { from: string; to: string },
  opts: {
    account?: string;
    http?: (req: Request) => Promise<Response>;
    cursor?: string | null;
  } = {},
): Promise<{ rows: Row[]; cursor: string | null }> {
  const def = connector.streams.find((s) => s.name === stream);
  if (!def) throw new Error(stream);
  const state =
    opts.cursor === undefined
      ? null
      : {
          cursor: opts.cursor,
          backfilledFrom: null,
          lastSuccessAt: null,
          status: "ok" as const,
          consecutiveFailures: 0,
          notBefore: null,
          lastFullAt: null,
          liveIdsAt: null,
          liveIdsTriedAt: null,
        };
  const result = await def.read(ctx(opts.account ?? A, opts.http ?? replayTikTok(all)), {
    window,
    mode: "incremental",
    state,
  });
  return result as unknown as { rows: Row[]; cursor: string | null };
}

/** The recordings' made-up values for a day, by its index from 2026-10-01. */
const made = (i: number) => {
  const v = (i * 37) % 500;
  return {
    videoViews: 1000 + v,
    likes: 50 + (i % 40),
    comments: 5 + (i % 7),
    shares: 2 + (i % 5),
    gained: 20 + (i % 9),
    lost: 8 + (i % 5),
    bio: 3 + (i % 6),
    reach: 600 + (v % 300),
  };
};

describe("organic TikTok accounts", () => {
  it("lists exactly the login's own account, in UTC, keyed by its open_id", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      { id: A, name: "Demo Roasters", timeZone: "UTC", currency: null },
    ]);
    expect(await connector.identityKey?.(ctx())).toBe(A);
    const found = await discoverAccounts(connector, ctx());
    expect(found.accounts.map((a) => a.id)).toEqual([A]);
  });

  it("refuses a connection to an account other than the login's", async () => {
    const other = testContext({
      config: { businessId: B },
      credentials: credentials(A),
      http: replayTikTok(all),
    });
    await expect(connector.describeAccount?.(other)).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await connector.check(other)).toEqual({
      ok: false,
      reason: "This TikTok login is for another account",
    });
  });
});

describe("account_daily", () => {
  it("asks for the window and the day before it, with the tier, by the account holder's token", async () => {
    const { seen, http } = watching(replayTikTok(all));
    await read("account_daily", { from: "2026-11-20", to: "2026-11-21" }, { http });
    const get = new URL(seen.find((r) => r.url.includes("/business/get/"))?.url ?? "");
    expect(get.origin + get.pathname).toBe(
      "https://business-api.tiktok.com/open_api/v1.3/business/get/",
    );
    expect(get.searchParams.get("business_id")).toBe(A);
    expect(get.searchParams.get("start_date")).toBe("2026-11-19");
    expect(get.searchParams.get("end_date")).toBe("2026-11-21");
    expect(JSON.parse(get.searchParams.get("fields") ?? "[]")).toEqual(
      expect.arrayContaining(["is_business_account", "has_advanced_access", "bio_link_clicks"]),
    );
    expect(seen[0]?.headers.get("Access-Token")).toBe("demo-tt-access-token");
  });

  it("keeps a Verified Business Account's gains, losses and bio link clicks, and no net change", async () => {
    const { rows } = await read<AccountDayRow>("account_daily", {
      from: "2026-11-20",
      to: "2026-11-20",
    });
    // 2026-11-20 is day 50 of the recordings.
    const m = made(50);
    expect(rows).toEqual([
      expect.objectContaining({
        date: "2026-11-20",
        accountId: A,
        videoViews: m.videoViews,
        likes: m.likes,
        comments: m.comments,
        shares: m.shares,
        followersGained: m.gained,
        followersLost: m.lost,
        followersNetChange: null,
        outboundClicks: m.bio,
      }),
    ]);
  });

  it("stores nothing a general account's tier doesn't get, and works out its net change", async () => {
    const { rows } = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-11-20", to: "2026-11-21" },
      { account: B },
    );
    expect(rows.map((r) => [r.date, r.followersGained, r.followersLost, r.outboundClicks])).toEqual(
      [
        ["2026-11-20", null, null, null],
        ["2026-11-21", null, null, null],
      ],
    );
    // The follower total rises 12 a day in the recordings: each day against the day before.
    expect(rows.map((r) => r.followersNetChange)).toEqual([12, 12]);
    expect(rows[0]?.videoViews).toBe(made(50).videoViews);
  });

  it("leaves out the days before Analytics was on, and the change into the first day", async () => {
    const { rows } = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-10-09", to: "2026-10-13" },
      { account: B },
    );
    // Analytics was turned on 2026-10-12: no row before it, and no day before it to compare with.
    expect(rows.map((r) => [r.date, r.followersNetChange])).toEqual([
      ["2026-10-12", null],
      ["2026-10-13", 12],
    ]);
  });

  it("lists every post on the first run, 20 a request, each riding on the day it was published", async () => {
    const { seen, http } = watching(replayTikTok(all));
    const { rows, cursor } = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-11-01", to: "2026-12-06" },
      { http },
    );
    const lists = seen
      .filter((r) => r.url.includes("/business/video/list/"))
      .map((r) => new URL(r.url));
    expect(
      lists.map((u) => [u.searchParams.get("max_count"), u.searchParams.get("cursor")]),
    ).toEqual([
      ["20", null],
      ["20", "1795000000"],
    ]);
    expect(JSON.parse(lists[0]?.searchParams.get("fields") ?? "[]")).toEqual([
      "item_id",
      "create_time",
      "caption",
      "media_type",
      "video_duration",
      "share_url",
    ]);
    const posts = rows.flatMap((r) => r.posts);
    expect(posts).toHaveLength(25);
    const newest = rows.find((r) => r.date === "2026-12-06")?.posts ?? [];
    expect(newest[0]).toEqual({
      id: "7400000000000000100",
      text: "Demo post 100 #demo",
      publishedAt: "2026-12-06T17:00:00.000Z",
      format: "video",
      durationSeconds: 15,
      permalink: "https://www.tiktok.com/@demo.roasters/video/7400000000000000100",
    });
    // Posts from before the window ride on its newest day, for the names table.
    expect(newest.length).toBeGreaterThan(1);
    const second = posts.find((p) => p.id === "7400000000000000099");
    expect(second?.text).toHaveLength(300);
    expect(second?.text?.endsWith("…")).toBe(true);
    expect(posts.find((p) => p.id === "7400000000000000098")?.format).toBe("photo");
    // A post TikTok gives no share_url for has no permalink: never one built from its id.
    expect(posts.find((p) => p.id === "7400000000000000096")).toMatchObject({
      format: "text",
      text: null,
      permalink: null,
    });
    expect(JSON.parse(cursor ?? "{}")).toEqual({ newest: 1796576400, fullOn: "2026-12-06" });
  });

  it("lists only newer posts after that, and every post again once a week", async () => {
    const stored = JSON.stringify({ newest: 1796576400, fullOn: "2026-12-04" });
    const { seen, http } = watching(replayTikTok(all));
    const later = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-12-05", to: "2026-12-06" },
      { http, cursor: stored },
    );
    expect(later.rows.flatMap((r) => r.posts)).toEqual([]);
    expect(seen.filter((r) => r.url.includes("/business/video/list/"))).toHaveLength(1);
    expect(JSON.parse(later.cursor ?? "{}")).toEqual({ newest: 1796576400, fullOn: "2026-12-04" });

    const weekOld = JSON.stringify({ newest: 1796576400, fullOn: "2026-11-29" });
    const whole = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-12-05", to: "2026-12-06" },
      { cursor: weekOld },
    );
    expect(whole.rows.flatMap((r) => r.posts)).toHaveLength(25);
    expect(JSON.parse(whole.cursor ?? "{}").fullOn).toBe("2026-12-06");
  });

  it("keeps the cursor when no day comes back to carry the posts", async () => {
    const { rows, cursor } = await read<AccountDayRow>(
      "account_daily",
      { from: "2026-10-02", to: "2026-10-05" },
      { cursor: null },
    );
    expect(rows).toEqual([]);
    expect(cursor).toBeNull();
  });

  it("sorts TikTok's media types and captions", () => {
    expect(postFormat("VIDEO")).toBe("video");
    expect(postFormat("Photo")).toBe("photo");
    expect(postFormat("no such type!")).toBeNull();
    expect(postFormat(undefined)).toBeNull();
    expect(postText("  hi  ")).toBe("hi");
    expect(postText("")).toBeNull();
    expect(tierOf({})).toEqual({ advanced: false, business: false });
    expect(tierOf({ has_advanced_access: true })).toEqual({ advanced: true, business: false });
    expect(tierOf({ is_business_account: true })).toEqual({ advanced: true, business: true });
  });
});

describe("account_followers", () => {
  it("fills past days from the daily total, and today from the lifetime levels", async () => {
    const { seen, http } = watching(replayTikTok(all));
    const { rows } = await read<FollowersRow>(
      "account_followers",
      { from: "2026-12-05", to: "2026-12-07" },
      { http },
    );
    const get = new URL(seen[0]?.url ?? "");
    // Today's daily figures aren't in yet: the days asked for end yesterday.
    expect(get.searchParams.get("end_date")).toBe("2026-12-06");
    const base = { accountId: A, name: "Demo Roasters", handle: "demo.roasters" };
    expect(rows).toEqual([
      { ...base, date: "2026-12-05", followers: 10000 + 12 * 65, posts: null },
      { ...base, date: "2026-12-06", followers: 10000 + 12 * 66, posts: null },
      { ...base, date: "2026-12-07", followers: 10812, posts: 25 },
    ]);
  });
});

describe("reach_day", () => {
  it("reads people reached by day for a tier that gets it, and none for a general account", async () => {
    const window = { from: "2026-11-20", to: "2026-11-21" };
    expect((await read("reach_day", window)).rows).toEqual([
      { date: "2026-11-20", accountId: A, reach: made(50).reach },
      { date: "2026-11-21", accountId: A, reach: made(51).reach },
    ]);
    expect((await read("reach_day", window, { account: B })).rows).toEqual([]);
  });
});

describe("the account holder's tokens", () => {
  it("trades the code at the account holder's token endpoint, for a day's token and a year's refresh", async () => {
    const { seen, http } = watching(replayTikTok(all));
    const granted = await exchangeAuthCode(
      http,
      { clientId: "demo-tiktok-app-id", clientSecret: "demo-tiktok-app-secret" },
      "demo-code",
      "https://backcast.example/api/connect/callback/tiktok-account/",
      () => Date.parse("2026-12-07T12:00:00Z"),
    );
    expect(granted).toEqual({
      credentials: {
        appId: "demo-tiktok-app-id",
        appSecret: "demo-tiktok-app-secret",
        refreshToken: "demo-tt-refresh-token",
        accessToken: "demo-tt-access-token",
        openId: A,
      },
      expiresAt: "2026-12-08T12:00:00.000Z",
    });
    expect(seen[0]?.url).toBe(
      "https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/token/",
    );
    expect(await seen[0]?.json()).toEqual({
      client_id: "demo-tiktok-app-id",
      client_secret: "demo-tiktok-app-secret",
      grant_type: "authorization_code",
      auth_code: "demo-code",
      redirect_uri: "https://backcast.example/api/connect/callback/tiktok-account/",
    });
  });

  it("renews the access token, keeping the refresh token TikTok rotates, and names a pasted login's account", async () => {
    const { seen, http } = watching(replayTikTok(all));
    const { openId: _, ...pasted } = credentials();
    const renewed = await refreshAccessToken(
      {
        loginId: "new",
        credentials: { ...pasted, accessToken: "" },
        http,
        log: () => {},
        signal: AbortSignal.timeout(5000),
      },
      () => Date.parse("2026-12-07T12:00:00Z"),
    );
    expect(renewed.credentials).toMatchObject({
      accessToken: "demo-tt-access-token-2",
      refreshToken: "demo-tt-refresh-token-2",
      openId: A,
    });
    expect(renewed.expiresAt).toBe("2026-12-08T12:00:00.000Z");
    expect(await seen[0]?.json()).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "demo-tt-refresh-token",
    });
  });

  it("asks for a fresh sign-in when TikTok refuses the refresh token, and waits out a rate limit", async () => {
    const answering = (code: number) => async () =>
      Response.json({ code, message: "refused", request_id: "demo-request", data: {} });
    const refresh = (code: number) =>
      refreshAccessToken({
        loginId: "l",
        credentials: credentials(),
        http: answering(code),
        log: () => {},
        signal: AbortSignal.timeout(5000),
      });
    await expect(refresh(40104)).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(refresh(40002)).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(refresh(40100)).rejects.toBeInstanceOf(RateLimitedError);
  });
});
