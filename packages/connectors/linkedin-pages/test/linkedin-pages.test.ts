// The LinkedIn Pages connector's reads, on the hand-built recordings: UTC days from LinkedIn's time
// ranges, a quiet day of one finder holding 0 for its columns, the organic gain kept as a net
// change beside paid gains, posts by the day they were published (drafts and dark posts left out)
// with their format and readable text, the follower total dated the day read, and a scope removed
// later stopping only the streams that need it. Every id and number is made up.
import { AccessDeniedError, discoverAccounts, ReauthRequiredError } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { connector, postFormat, postText, spans } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type LinkedInRecording, replayLinkedIn } from "./replay.ts";

const ORG = "10000001";
const all = recordings as LinkedInRecording[];
const credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

const ctx = (http = replayLinkedIn(all)) =>
  testContext({ config: { organizationId: ORG }, credentials, http });

const read = async (
  stream: string,
  window: { from: string; to: string },
  http = replayLinkedIn(all),
) => {
  const def = connector.streams.find((s) => s.name === stream);
  if (!def) throw new Error(stream);
  const { rows } = await def.read(ctx(http), { window, mode: "incremental", state: null });
  return rows as unknown as Record<string, unknown>[];
};

/** The recordings' made-up values for a day, by its index from 2026-09-01. */
const made = (i: number) => {
  const v = (i * 37) % 1000;
  return {
    impressions: 400 + (v % 300),
    clicks: 20 + (v % 25),
    likes: 10 + (v % 15),
    comments: 1 + (v % 4),
    shares: v % 3,
    followersNetChange: (v % 7) - 2,
    followersGainedPaid: v % 3,
  };
};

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

/** The recordings with one path refused, as LinkedIn refuses a grant without the scope. */
function refusing(path: string, scopes: string): LinkedInRecording[] {
  return [
    ...all.filter((r) => r.path !== path),
    {
      path,
      query: all.find((r) => r.path === path)?.query ?? {},
      status: 403,
      body: { status: 403, serviceErrorCode: 100, message: "Not enough permissions to access" },
    },
    {
      method: "POST",
      path: "/oauth/v2/introspectToken",
      body: { active: true, client_id: "demo-client-id", scope: scopes },
    },
  ];
}

describe("LinkedIn Pages reads", () => {
  it("lists the pages the member administers, in UTC, keyed by the member", async () => {
    expect(await connector.listAccounts?.(ctx())).toEqual([
      { id: ORG, name: "Demo Company", timeZone: "UTC", currency: null },
      { id: "10000002", name: "Demo Outlet", timeZone: "UTC", currency: null },
    ]);
    expect(await connector.identityKey?.(ctx())).toBe("demoMember1");
    const found = await discoverAccounts(connector, ctx());
    expect(found.accounts.map((a) => a.id)).toEqual([ORG, "10000002"]);
    expect(found.rejected).toEqual([]);
  });

  it("asks for each UTC day by LinkedIn's time ranges, with the version headers", async () => {
    const { seen, http } = watching(replayLinkedIn(all));
    await read("page_daily", { from: "2026-11-20", to: "2026-11-21" }, http);
    const stats = seen.find((r) => r.url.includes("organizationalEntityShareStatistics"));
    expect(stats?.url).toBe(
      "https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A10000001&timeIntervals=(timeRange:(start:1795132800000,end:1795305600000),timeGranularityType:DAY)",
    );
    expect(stats?.headers.get("LinkedIn-Version")).toMatch(/^\d{6}$/);
    expect(stats?.headers.get("X-Restli-Protocol-Version")).toBe("2.0.0");
    expect(stats?.headers.get("Authorization")).toBe("Bearer demo-access-token");
    expect(spans("2026-01-01", "2026-03-05", 31)).toEqual([
      { from: "2026-01-01", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-03-03" },
      { from: "2026-03-04", to: "2026-03-05" },
    ]);
  });

  it("reads a page's days: impressions, clicks, reactions, comments, shares and follower gains", async () => {
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-20" });
    // 2026-11-20 is day 80 of the recordings.
    expect(rows).toEqual([
      expect.objectContaining({ date: "2026-11-20", accountId: ORG, ...made(80) }),
    ]);
  });

  it("holds 0 for one finder's columns on a day only the other reports", async () => {
    const rows = await read("page_daily", { from: "2026-11-13", to: "2026-11-21" });
    const day = (d: string) => rows.find((r) => r.date === d);
    // Day 73 (2026-11-13) has no share statistics; day 81 (2026-11-21) no follower gains.
    expect(day("2026-11-13")).toMatchObject({
      impressions: 0,
      clicks: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      followersNetChange: made(73).followersNetChange,
    });
    expect(day("2026-11-21")).toMatchObject({
      impressions: made(81).impressions,
      followersNetChange: 0,
      followersGainedPaid: 0,
    });
    // A gain below zero is kept: LinkedIn's organic gain nets unfollows in.
    expect(rows.some((r) => Number(r.followersNetChange) < 0)).toBe(true);
  });

  it("files each published post under its UTC day, with its format and readable text", async () => {
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-25" });
    const posts = Object.fromEntries(rows.map((r) => [r.date, r.posts]));
    // Created on the 18th, scheduled for the 20th; the album went out earlier the same day.
    expect(posts["2026-11-20"]).toEqual([
      {
        id: "urn:li:share:7000000000000000001",
        text: "Spring drop is live #newcolors with Demo Outlet (today only)",
        publishedAt: "2026-11-20T08:15:00.000Z",
        format: "carousel",
      },
      {
        id: "urn:li:share:7000000000000000002",
        text: "Read the field guide",
        publishedAt: "2026-11-20T16:00:00.000Z",
        format: "link",
      },
    ]);
    expect(posts["2026-11-21"]).toEqual([
      expect.objectContaining({ id: "urn:li:ugcPost:7000000000000000003", format: "video" }),
    ]);
    // The dark post (the 23rd) and the draft (the 24th) aren't organic posts.
    expect(posts["2026-11-23"]).toEqual([]);
    expect(posts["2026-11-24"]).toEqual([]);
    expect(posts["2026-11-25"]).toEqual([expect.objectContaining({ format: "poll" })]);
  });

  it("reads the post list back only as far as it needs, a page at a time", async () => {
    // A post every 12 hours, newest first: 50 days a page.
    const many = Array.from({ length: 300 }, (_, n) => ({
      id: `urn:li:share:7100000000000${String(1000 - n).padStart(6, "0")}`,
      createdAt: Date.parse("2026-11-25T12:00:00Z") - n * 43_200_000,
      publishedAt: Date.parse("2026-11-25T12:00:00Z") - n * 43_200_000,
      lifecycleState: "PUBLISHED",
    }));
    const listed = all.map((r) =>
      r.path === "/rest/posts" ? { ...r, body: { paging: {}, elements: many } } : r,
    );
    const { seen, http } = watching(replayLinkedIn(listed));
    const rows = await read("page_daily", { from: "2026-11-20", to: "2026-11-25" }, http);
    expect(rows.flatMap((r) => r.posts as unknown[])).toHaveLength(12);
    // Two of the three pages reach back past the window and its margin for scheduled posts.
    expect(seen.filter((r) => r.url.includes("/rest/posts")).map((r) => r.url)).toEqual([
      expect.stringContaining("&start=0&count=100"),
      expect.stringContaining("&start=100&count=100"),
    ]);
  });

  it("reads the follower total and names as they stand, dated the day read", async () => {
    expect(await read("page_followers", { from: "2026-12-07", to: "2026-12-07" })).toEqual([
      {
        date: "2026-12-07",
        accountId: ORG,
        name: "Demo Company",
        handle: "demo-company",
        followers: 5321,
      },
    ]);
  });

  it("lands rows the warehouse mappings accept", async () => {
    const [day] = await read("page_daily", { from: "2026-11-20", to: "2026-11-20" });
    expect(mappings.linkedinPageDay.safeParse(day).success).toBe(true);
    const [followers] = await read("page_followers", { from: "2026-12-07", to: "2026-12-07" });
    expect(mappings.linkedinPageFollowersSnapshot.safeParse(followers).success).toBe(true);
  });
});

describe("LinkedIn Pages and the access a grant has", () => {
  const window = { from: "2026-11-20", to: "2026-11-20" };

  it("asks for a fresh sign-in, naming the scope, when the grant lost one a stream needs", async () => {
    const http = replayLinkedIn(
      refusing(
        "/rest/organizationalEntityFollowerStatistics",
        "r_organization_social,r_basicprofile",
      ),
    );
    const error = await read("page_daily", window, http).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect((error as Error).message).toContain("rw_organization_admin");
  });

  it("keeps a stream syncing when the scope removed is one it doesn't need", async () => {
    const http = replayLinkedIn(refusing("/rest/posts", "rw_organization_admin,r_basicprofile"));
    await expect(read("page_daily", window, http)).rejects.toBeInstanceOf(ReauthRequiredError);
    // The follower total needs only the admin scope, which the grant still has.
    expect(await read("page_followers", window, http)).toHaveLength(1);
  });

  it("is lost access to the page, not a sign-in, when every scope is still there", async () => {
    const http = replayLinkedIn(
      refusing(
        "/rest/organizationalEntityShareStatistics",
        "r_organization_social,rw_organization_admin,r_basicprofile",
      ),
    );
    await expect(read("page_daily", window, http)).rejects.toBeInstanceOf(AccessDeniedError);
    const check = await connector.check(ctx(http));
    expect(check.ok).toBe(false);
  });
});

describe("LinkedIn post text and formats", () => {
  it("reads LinkedIn's little text format as people see it, cut short", () => {
    expect(postText("Try {hashtag|\\#|recipes} \\*now\\*")).toBe("Try #recipes *now*");
    expect(postText("  ")).toBeNull();
    expect(postText(undefined)).toBeNull();
    const long = postText("x".repeat(400));
    expect(long).toHaveLength(300);
    expect(long?.endsWith("…")).toBe(true);
  });

  it("reads mentions as names and leaves unclosed markup as written", () => {
    expect(postText("Hi @[Demo Outlet](urn:li:organization:1) and {hashtag|#|tea}")).toBe(
      "Hi Demo Outlet and #tea",
    );
    expect(postText("{hashtag|\\#|open @[Name](http://x) @[x")).toBe(
      "{hashtag|#|open @[Name](http://x) @[x",
    );
  });

  it("stays fast on long input full of openers that never close", () => {
    const started = performance.now();
    postText("{hashtag|#|".repeat(20_000));
    postText("@[".repeat(50_000));
    postText(`@[a]${"(urn:li:".repeat(20_000)}`);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("names a post's format from its content", () => {
    expect(postFormat({ content: { media: { id: "urn:li:image:A" } } })).toBe("image");
    expect(postFormat({ content: { media: { id: "urn:li:document:A" } } })).toBe("document");
    expect(postFormat({ content: { carousel: {} } })).toBe("carousel");
    expect(postFormat({ reshareContext: { parent: "urn:li:share:1" } })).toBe("reshare");
    expect(postFormat({})).toBe("status");
  });
});
