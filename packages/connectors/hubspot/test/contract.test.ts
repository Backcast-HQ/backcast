import {
  AccessDeniedError,
  discoverAccounts,
  initialStreamState,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  runLiveIds,
  runSync,
  TransientError,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import {
  classifyHubSpotError,
  connector,
  ENGAGEMENT_FLOOR,
  readDeals,
  readEmails,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

// Joined at run time: written out whole, a made-up token still looks like a real one to
// secret scanning.
const credentials = {
  accessToken: ["pat", "na1", "00000000-0000-0000-0000-000000000000"].join("-"),
};

const context = (exchanges: Exchange[] = recordings as Exchange[], portalId = "4000001") =>
  testContext({
    config: { portalId },
    credentials,
    http: replay(exchanges).http,
    // The brand's reporting zone, taken when connecting: never the portal's own.
    accountTimeZone: "America/New_York",
  });

describeConnectorContract(connector, { today: "2026-12-07", context: () => context() });

const sync = async (stream: string, ctx = context()) => {
  const dest = new MemoryDestination();
  const result = await runSync(connector, stream, ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  return {
    result,
    rows: dest.rows(ctx.connectionId, stream) as unknown as Record<string, unknown>[],
  };
};

describe("hubspot contacts", () => {
  it("counts contacts per brand day by stage and source, every page, in the window only", async () => {
    const { result, rows } = await sync("contact_daily");
    expect(result.error).toBeUndefined();
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          date: "2026-12-01",
          lifecycleStage: "lead",
          originalSource: "ORGANIC_SEARCH",
          contacts: 2,
        },
        // 03:30 UTC on December 2 is December 1 in New York.
        {
          date: "2026-12-01",
          lifecycleStage: "customer",
          originalSource: "PAID_SEARCH",
          contacts: 1,
        },
        { date: "2026-12-02", lifecycleStage: "", originalSource: "", contacts: 1 },
      ]),
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(mappings.contactsDaily.safeParse(row).success).toBe(true);
  });
});

describe("hubspot deals", () => {
  it("lands changed deals whole, with names, and a tombstone for one deleted", async () => {
    const { result, rows } = await sync("deals");
    expect(result.error).toBeUndefined();
    const byId = new Map(rows.map((r) => [r.dealId, r]));
    // Raw keeps each deal on the day it last changed; it counts as created on its creation day.
    expect(byId.get("601")).toEqual({
      date: "2026-12-01",
      dealId: "601",
      happenedAt: "2026-12-01T18:05:00.000Z",
      createdAt: "2026-11-03T14:00:00.000Z",
      deleted: false,
      closedAt: "2026-12-01T18:00:00.000Z",
      pipelineId: "default",
      pipelineLabel: "Sales Pipeline",
      stageId: "closedwon",
      stageLabel: "Closed won",
      isClosed: true,
      isWon: true,
      amount: "2500.5",
      currency: "USD",
      originalSource: "PAID_SOCIAL",
    });
    // An open deal's expected close date isn't a close; a deal with no amount has none.
    expect(byId.get("602")).toMatchObject({
      createdAt: "2026-06-01T14:00:00.000Z",
      isClosed: false,
      closedAt: null,
      amount: null,
      originalSource: "",
    });
    expect(byId.get("603")).toMatchObject({ isClosed: true, isWon: false, amount: "100" });
    expect(byId.get("604")).toEqual({
      date: "2026-12-03",
      dealId: "604",
      happenedAt: "2026-12-03T10:00:00.000Z",
      deleted: true,
    });
    // Archived before the window: already gone from Backcast on an earlier sync.
    expect(byId.has("605")).toBe(false);
    for (const row of rows) expect(mappings.dealRecord.safeParse(row).success).toBe(true);
  });

  it("takes when a closed deal entered its stage as its close when its close date was cleared", async () => {
    const cleared = (recordings as Exchange[]).map((e) => {
      const body = e.response.body as { results?: { id: string; properties: object }[] };
      if (!e.request.url.endsWith("/deals/search") || !body.results) return e;
      return {
        ...e,
        response: {
          body: {
            ...body,
            results: body.results.map((r) =>
              r.id === "603"
                ? {
                    ...r,
                    properties: {
                      ...r.properties,
                      closedate: null,
                      hs_v2_date_entered_current_stage: "2026-12-02T11:00:00.000Z",
                    },
                  }
                : r,
            ),
          },
        },
      };
    });
    const { rows } = await sync("deals", context(cleared));
    expect(rows.find((r) => r.dealId === "603")).toMatchObject({
      isClosed: true,
      closedAt: "2026-12-02T11:00:00.000Z",
    });
  });

  it("loads a deal of any age that changed in a backfill window, on its own day", async () => {
    const rows = await readDeals(context(), { from: "2026-12-01", to: "2026-12-06" });
    // Made in June, changed in the window: loaded whole, kept on the day it changed.
    expect(rows.find((r) => r.dealId === "602")).toMatchObject({
      date: "2026-12-03",
      createdAt: expect.stringMatching(/^2026-06-01T/),
    });
  });

  it("leaves out a deal whose creation date is impossible, rather than stop every deal", async () => {
    const bad = (recordings as Exchange[]).map((e) => {
      const body = e.response.body as { results?: { id: string; properties: object }[] };
      if (!e.request.url.endsWith("/deals/search") || !body.results) return e;
      const results = body.results.map((r) =>
        r.id === "603"
          ? { ...r, properties: { ...r.properties, createdate: "1970-01-01T00:00:00.000Z" } }
          : r,
      );
      return { ...e, response: { body: { ...body, results } } };
    });
    const rows = await readDeals(context(bad), { from: "2026-12-01", to: "2026-12-06" });
    expect(rows.map((r) => r.dealId).sort()).toEqual(["601", "602", "604"]);
  });

  it("leaves out a deal created after its last change, a bad import", async () => {
    const bad = (recordings as Exchange[]).map((e) => {
      const body = e.response.body as { results?: { id: string; properties: object }[] };
      if (!e.request.url.endsWith("/deals/search") || !body.results) return e;
      const results = body.results.map((r) =>
        r.id === "603"
          ? { ...r, properties: { ...r.properties, createdate: "2026-12-05T00:00:00.000Z" } }
          : r,
      );
      return { ...e, response: { body: { ...body, results } } };
    });
    const rows = await readDeals(context(bad), { from: "2026-12-01", to: "2026-12-06" });
    expect(rows.map((r) => r.dealId).sort()).toEqual(["601", "602", "604"]);
  });

  it("leaves a deal changed after the window to the window that reads it", async () => {
    // The search reaches a day past the window; 601 changed on December 1, 602 on December 3.
    const rows = await readDeals(context(), { from: "2026-11-25", to: "2026-11-30" });
    expect(rows.filter((r) => !r.deleted).map((r) => r.dealId)).toEqual([]);
    expect(rows.every((r) => r.date <= "2026-11-30")).toBe(true);
  });

  it("refuses a token that reaches another portal", async () => {
    const { result } = await sync("deals", context(recordings as Exchange[], "4000002"));
    expect(String(result.error)).toMatch(/reaches portal 4000001, not 4000002/);
  });
});

describe("hubspot live deal ids", () => {
  const deals = connector.streams.find((s) => s.name === "deals");
  const liveIds = (ctx = context()) => runLiveIds(connector, "deals", ctx, dest, state());
  let dest: MemoryDestination;
  const state = () => ({
    state: initialStreamState(),
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });

  it("lists every live deal, page by page, weekly, asking for no properties", async () => {
    expect(deals?.liveIds?.everyHours).toBe(168);
    const { http, requests } = replay(recordings as Exchange[]);
    const listed: string[] = [];
    for await (const id of deals?.liveIds?.list({ ...context(), http }) ?? []) listed.push(id);
    expect(listed).toEqual(["601", "602", "603", "699"]);
    expect(requests.map((r) => r.url)).toEqual([
      "https://api.hubapi.com/crm/v3/objects/deals?limit=100",
      "https://api.hubapi.com/crm/v3/objects/deals?limit=100&after=603",
    ]);
  });

  it("removes a deal Backcast holds that HubSpot no longer has", async () => {
    dest = new MemoryDestination();
    const ctx = context();
    expect(
      (
        await runSync(connector, "deals", ctx, dest, {
          today: "2026-12-07",
          mode: "incremental",
          state: null,
          now: () => "2026-12-07T12:00:00.000Z",
          sleep: async () => {},
        })
      ).error,
    ).toBeUndefined();
    // A deal deleted for good long ago, which no tombstone will ever name.
    const gone = { date: "2026-01-05", dealId: "590", happenedAt: "2026-01-05T10:00:00.000Z" };
    await dest.replaceGroups(ctx.connectionId, "deals", "dealId", ["590"], [gone as never]);
    const result = await liveIds(ctx);
    expect(result.error).toBeUndefined();
    // 604's tombstone row goes too: HubSpot no longer lists it, and wh holds nothing for it.
    expect(result.outcome).toEqual({ held: false, listed: 4, heldGroups: 5, deleted: 2 });
    const left = dest.rows(ctx.connectionId, "deals") as unknown as { dealId: string }[];
    expect(left.map((r) => r.dealId).sort()).toEqual(["601", "602", "603"]);
  });

  it("removes nothing when a page fails", async () => {
    dest = new MemoryDestination();
    const ctx = context(
      (recordings as Exchange[]).map((e) =>
        e.request.url.endsWith("deals?limit=100&after=603")
          ? { ...e, response: { status: 403, body: { category: "MISSING_SCOPES" } } }
          : e,
      ),
    );
    const gone = { date: "2026-01-05", dealId: "590", happenedAt: "2026-01-05T10:00:00.000Z" };
    await dest.replaceGroups(ctx.connectionId, "deals", "dealId", ["590"], [gone as never]);
    const result = await liveIds(ctx);
    expect(result.error).toBeDefined();
    expect(dest.rows(ctx.connectionId, "deals")).toHaveLength(1);
  });
});

describe("hubspot marketing emails", () => {
  /** The recordings with each email's counters changed, or the email list answering `status`. */
  const emails = (
    change: (counters: Record<string, number>) => Record<string, number>,
    status?: number,
  ) =>
    (recordings as Exchange[]).map((e) => {
      if (!e.request.url.includes("/marketing/v3/emails")) return e;
      if (status !== undefined) {
        return { ...e, response: { status, body: { status: "error", category: "FORBIDDEN" } } };
      }
      const body = e.response.body as { results: { stats: { counters: object } }[] };
      const results = body.results.map((r) => ({
        ...r,
        stats: { ...r.stats, counters: change(r.stats.counters as Record<string, number>) },
      }));
      return { ...e, response: { body: { ...body, results } } };
    });

  it("lands each sent email on the brand day it was published, every page, in the window only", async () => {
    const { result, rows } = await sync("marketing_emails");
    expect(result.error).toBeUndefined();
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          date: "2026-12-01",
          emailId: "701",
          emailName: "Demo newsletter 1",
          recipients: 1000,
          delivered: 990,
          bounced: 10,
          opens: 300,
          clicks: 40,
          unsubscribes: 3,
          currency: "USD",
        },
        // 03:30 UTC on December 3 is December 2 in New York.
        expect.objectContaining({ date: "2026-12-02", emailId: "704", recipients: 500 }),
        // Counters HubSpot leaves out are none yet.
        expect.objectContaining({ emailId: "706", bounced: 0, unsubscribes: 0 }),
      ]),
    );
    // No draft, no scheduled email with nothing sent, nothing published before the window.
    expect(rows.map((r) => r.emailId).sort()).toEqual(["701", "704", "706"]);
    for (const row of rows) {
      expect(mappings.marketingEmailsDaily.safeParse(row).success).toBe(true);
    }
  });

  it("reads no emails from a portal without Marketing Hub, and stays healthy", async () => {
    const { result, rows } = await sync("marketing_emails", context(emails((c) => c, 403)));
    expect(result.error).toBeUndefined();
    expect(rows).toEqual([]);
  });

  it("fails on stats that came back short, rather than store zeros", async () => {
    const short = emails((c) =>
      c.sent ? { ...c, delivered: ENGAGEMENT_FLOOR, open: 0, click: 0 } : c,
    );
    await expect(
      readEmails(context(short), { from: "2026-12-01", to: "2026-12-06" }),
    ).rejects.toThrow(PermanentError);
    // A small send with no opens yet is believable.
    const quiet = emails((c) => (c.sent ? { ...c, delivered: 10, open: 0, click: 0 } : c));
    const rows = await readEmails(context(quiet), { from: "2026-12-01", to: "2026-12-06" });
    expect(rows).toHaveLength(3);
  });

  it("still fails on any other error", async () => {
    const { result } = await sync("marketing_emails", context(emails((c) => c, 500)));
    expect(result.error).toBeInstanceOf(TransientError);
  });
});

describe("hubspot logins", () => {
  it("lists the one portal a token reaches, with its currency and no zone of its own", async () => {
    const found = await discoverAccounts(connector, context());
    expect(found.accounts).toEqual([
      {
        id: "4000001",
        name: "HubSpot 4000001 (app.hubspot.com)",
        timeZone: null,
        currency: "USD",
      },
    ]);
  });

  it("maps HubSpot's errors", () => {
    expect(classifyHubSpotError(401, "{}", "x")).toBeInstanceOf(ReauthRequiredError);
    expect(
      classifyHubSpotError(403, JSON.stringify({ category: "MISSING_SCOPES" }), "x"),
    ).toBeInstanceOf(ReauthRequiredError);
    expect(classifyHubSpotError(403, "{}", "x")).toBeInstanceOf(AccessDeniedError);
    expect(classifyHubSpotError(400, "{}", "x")).toBeInstanceOf(PermanentError);
    expect(classifyHubSpotError(500, "{}", "x")).toBeInstanceOf(TransientError);
    const burst = classifyHubSpotError(429, JSON.stringify({ policyName: "SECONDLY" }), "x", "3");
    expect(burst).toBeInstanceOf(RateLimitedError);
    expect((burst as RateLimitedError).retryAfterSeconds).toBe(3);
    expect(classifyHubSpotError(429, JSON.stringify({ policyName: "DAILY" }), "x")).toBeInstanceOf(
      QuotaExhaustedError,
    );
  });
});
