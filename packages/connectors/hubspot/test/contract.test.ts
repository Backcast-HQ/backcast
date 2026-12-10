import {
  AccessDeniedError,
  discoverAccounts,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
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
import { classifyHubSpotError, connector, readDeals } from "../src/index.ts";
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
    expect(byId.get("601")).toEqual({
      date: "2026-11-03",
      dealId: "601",
      happenedAt: "2026-11-03T14:00:00.000Z",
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
      date: "2026-06-01",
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
    // Made in June, changed in the window: loaded whole, on the day it was made.
    expect(rows.find((r) => r.dealId === "602")).toMatchObject({ date: "2026-06-01" });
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

  it("refuses a token that reaches another portal", async () => {
    const { result } = await sync("deals", context(recordings as Exchange[], "4000002"));
    expect(String(result.error)).toMatch(/reaches portal 4000001, not 4000002/);
  });
});

describe("hubspot marketing emails", () => {
  it("lands sent emails on their publish day with lifetime counters, skipping drafts", async () => {
    const { result, rows } = await sync("marketing_emails");
    expect(result.error).toBeUndefined();
    expect(rows).toEqual([
      {
        date: "2026-12-01",
        emailId: "701",
        emailName: "December newsletter",
        recipients: 1000,
        delivered: 990,
        bounced: 10,
        opens: 300,
        clicks: 40,
        unsubscribes: 3,
        currency: "USD",
      },
    ]);
    for (const row of rows) expect(mappings.marketingEmailDaily.safeParse(row).success).toBe(true);
  });

  it("reads no emails from a portal without Marketing Hub, and stays healthy", async () => {
    const refused = (recordings as Exchange[]).map((e) =>
      e.request.url.includes("/marketing/v3/emails")
        ? {
            ...e,
            response: {
              status: 403,
              body: {
                status: "error",
                message: "This app hasn't been granted all required scopes",
                category: "MISSING_SCOPES",
              },
            },
          }
        : e,
    );
    const { result, rows } = await sync("marketing_emails", context(refused));
    expect(result.error).toBeUndefined();
    expect(rows).toEqual([]);
  });

  it("refuses thousands delivered with no opens or clicks: the stats came back short", async () => {
    const short = (recordings as Exchange[]).map((e) =>
      e.request.url.includes("/marketing/v3/emails")
        ? {
            ...e,
            response: {
              body: {
                results: [
                  {
                    id: "701",
                    name: "December newsletter",
                    publishDate: "2026-12-01T14:00:00Z",
                    stats: { counters: { sent: 5000, delivered: 4900 } },
                  },
                ],
              },
            },
          }
        : e,
    );
    const { result } = await sync("marketing_emails", context(short));
    expect(String(result.error)).toMatch(/no opens or clicks/);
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
