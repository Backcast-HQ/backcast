// The organic Pinterest connector's reads, on the hand-built recordings: the business profiles a
// login reaches (its own, and ad account owners', deduplicated, personal ones left out), organic
// UTC days in Pinterest Analytics' default view, only days Pinterest has stored, video views only
// where the account gives them, a shared profile read through its ad account on every call, and
// the follower total dated the day read. Every id and number is made up.
import { AccessDeniedError, discoverAccounts } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { type Config, connector, spans, type ProfileDayRow } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type PinterestRecording, replayPinterest } from "./replay.ts";

const OWN = "1000000000001";
const SHARED = "1000000000002";
const all = recordings as PinterestRecording[];
const credentials = {
  clientId: "demo-pinterest-app-id",
  clientSecret: "demo-pinterest-app-secret",
  refreshToken: "demo-pinterest-refresh-token",
  accessToken: "demo-pinterest-access-token",
};

const ctx = (config: Config = { profileId: OWN }, http = replayPinterest(all)) =>
  testContext({ config, credentials, http });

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
  config: Config = { profileId: OWN },
  http = replayPinterest(all),
): Promise<Row[]> {
  const def = connector.streams.find((s) => s.name === stream);
  if (!def) throw new Error(stream);
  const { rows } = await def.read(ctx(config, http), { window, mode: "incremental", state: null });
  return rows as unknown as Row[];
}

/** The recordings' made-up values for a day, by its index from 2026-09-01. */
const made = (i: number, scale = 1) => {
  const v = (i * 29) % 400;
  return {
    impressions: scale * (2000 + v),
    saves: scale * (40 + (i % 17)),
    pinClicks: scale * (90 + (i % 23)),
    outboundClicks: scale * (25 + (i % 11)),
    engagements: scale * (160 + (i % 31)),
  };
};

describe("organic Pinterest profiles", () => {
  it("lists the login's business profile and each ad account owner's, once each, in UTC", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      { id: OWN, name: "Demo Roasters", timeZone: "UTC", currency: null },
      {
        id: SHARED,
        name: "Demo Tea House",
        timeZone: "UTC",
        currency: null,
        parentId: "549000000002",
      },
    ]);
    // A personal profile's ad account, and one whose owner can't be read, offer nothing.
    const found = await discoverAccounts(connector, ctx());
    expect(found.accounts.map((a) => a.id)).toEqual([OWN, SHARED]);
    expect(await connector.identityKey?.(ctx())).toBe(OWN);
  });

  it("describes a profile, and refuses one its ad account no longer belongs to", async () => {
    expect(
      await connector.describeAccount?.(ctx({ profileId: SHARED, adAccountId: "549000000002" })),
    ).toMatchObject({ id: SHARED, name: "Demo Tea House", timeZone: "UTC", currency: null });
    await expect(
      connector.describeAccount?.(ctx({ profileId: SHARED, adAccountId: "549000000001" })),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await connector.check(ctx({ profileId: SHARED }))).toEqual({
      ok: false,
      reason: `This Pinterest login is no longer profile ${SHARED}`,
    });
  });
});

describe("profile_daily", () => {
  it("asks for organic activity on the profile's Pins and its claimed site's, in UTC days", async () => {
    const { seen, http } = watching(replayPinterest(all));
    await read("profile_daily", { from: "2026-11-20", to: "2026-11-21" }, { profileId: OWN }, http);
    const url = new URL(seen[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://api.pinterest.com/v5/user_account/analytics");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start_date: "2026-11-20",
      end_date: "2026-11-21",
      content_type: "ORGANIC",
      source: "ALL",
      from_claimed_content: "BOTH",
    });
    expect(seen[0]?.headers.get("Authorization")).toBe("Bearer demo-pinterest-access-token");
  });

  it("reads a day's impressions, Pin clicks, outbound clicks, saves and engagements", async () => {
    const rows = await read<ProfileDayRow>("profile_daily", {
      from: "2026-11-20",
      to: "2026-11-20",
    });
    // 2026-11-20 is day 80 of the recordings. This account gives no video views by day.
    expect(rows).toEqual([{ date: "2026-11-20", accountId: OWN, ...made(80), videoViews: null }]);
  });

  it("stores ready and estimated days only: none before the profile was claimed, none processing", async () => {
    const early = await read<ProfileDayRow>("profile_daily", {
      from: "2026-09-09",
      to: "2026-09-13",
    });
    expect(early.map((r) => r.date)).toEqual(["2026-09-12", "2026-09-13"]);
    const late = await read<ProfileDayRow>("profile_daily", {
      from: "2026-12-04",
      to: "2026-12-07",
    });
    expect(late.map((r) => r.date)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06"]);
  });

  it("reads a shared profile through its ad account, with video views where it gives them", async () => {
    const { seen, http } = watching(replayPinterest(all));
    const config = { profileId: SHARED, adAccountId: "549000000002" };
    const rows = await read<ProfileDayRow>(
      "profile_daily",
      { from: "2026-11-20", to: "2026-11-20" },
      config,
      http,
    );
    expect(new URL(seen[0]?.url ?? "").searchParams.get("ad_account_id")).toBe("549000000002");
    expect(rows).toEqual([
      { date: "2026-11-20", accountId: SHARED, ...made(80, 2), videoViews: 300 + (80 % 19) },
    ]);
  });

  it("asks at most 90 days a request", () => {
    expect(spans("2026-01-01", "2026-04-15", 90)).toEqual([
      { from: "2026-01-01", to: "2026-03-31" },
      { from: "2026-04-01", to: "2026-04-15" },
    ]);
  });
});

describe("the login", () => {
  it("renews its access token as Pinterest Ads' does, keeping the rotated refresh token", async () => {
    const renewed = await connector.refresh?.({
      loginId: "l",
      credentials,
      http: replayPinterest(all),
      log: () => {},
      signal: AbortSignal.timeout(5000),
    });
    expect(renewed?.credentials).toEqual({
      ...credentials,
      accessToken: "demo-pinterest-access-token-2",
      refreshToken: "demo-pinterest-refresh-token-2",
    });
  });
});

describe("profile_followers", () => {
  it("dates the follower total the day read, with the profile's names", async () => {
    expect(await read("profile_followers", { from: "2026-12-07", to: "2026-12-07" })).toEqual([
      {
        date: "2026-12-07",
        accountId: OWN,
        name: "Demo Roasters",
        handle: "demo.roasters",
        followers: 4200,
      },
    ]);
  });
});
