// Campaign changes from Google's change_event (ADR 0053): each event becomes a row per kind of change,
// dated in the account's zone, with old and new values where Google gives them, and never who made
// it. A refused change log lands nothing and says so in the cursor. Events are made up.
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { runSync } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  changeEventQuery,
  changeLogAccess,
  connector,
  instantIn,
  toChangeEventRows,
  type Config,
  type Credentials,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const ZONE = "America/Chicago";
const config: Config = { customerId: "1234567890" };
const credentials: Credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

describe("google ads change events", () => {
  it("reads a wall-clock time in the account's zone as an instant, across DST", () => {
    expect(instantIn("2026-12-03 23:40:11.000512", ZONE)).toBe("2026-12-04T05:40:11.000Z");
    expect(instantIn("2026-07-03 23:40:11", ZONE)).toBe("2026-07-04T04:40:11.000Z");
  });

  it("asks for the window's days, a LIMIT, and never who made a change", () => {
    const q = changeEventQuery({ from: "2026-12-01", to: "2026-12-07" });
    expect(q).toContain("change_event.change_date_time >= '2026-12-01 00:00:00'");
    expect(q).toContain("change_event.change_date_time < '2026-12-08 00:00:00'");
    expect(q).toContain("LIMIT 10000");
    expect(q).not.toContain("user_email");
  });

  it("turns each event into a row per kind, with old and new values", async () => {
    const recording = (recordings as BodyRecording[]).find((r) =>
      r.bodyIncludes?.includes("'2026-12-01 00:00:00'"),
    );
    const results = (recording?.body as { results: unknown[] }[])[0]?.results ?? [];
    const rows = results.flatMap((r) => toChangeEventRows(r, ZONE));
    expect(
      rows.map((r) => [
        r.date,
        r.level,
        r.changeKind,
        r.campaignId,
        r.adGroupId,
        r.adId,
        r.oldValue,
        r.newValue,
      ]),
    ).toEqual([
      ["2026-12-02", "campaign", "budget", "20000000001", null, null, "50", "80"],
      // Paused and renamed in one edit: two rows. 23:40 in Chicago is still the 3rd.
      ["2026-12-03", "campaign", "status", "20000000002", null, null, "ENABLED", "PAUSED"],
      [
        "2026-12-03",
        "campaign",
        "name",
        "20000000002",
        null,
        null,
        "Demo Campaign 2",
        "Demo Campaign 2 (paused)",
      ],
      ["2026-12-05", "ad_group", "bid", "20000000001", "40000000001", null, "1.2", "1.5"],
      // A new ad is a status change to CREATED; a new keyword is only "targeting".
      ["2026-12-06", "ad", "status", "20000000001", "40000000001", "50000000009", null, "CREATED"],
      ["2026-12-06", "ad_group", "targeting", "20000000001", "40000000001", null, null, null],
    ]);
    expect(new Set(rows.map((r) => r.eventId)).size).toBe(rows.length);
    expect(rows[1]?.eventId).toBe("customers/1234567890/changeEvents/1765036800000000~1~0#status");
    expect(JSON.stringify(rows)).not.toMatch(/user|email/i);
  });

  it("lands nothing and says so when the change log is refused", async () => {
    const denied = {
      method: "POST",
      url: "https://googleads.googleapis.com/v26/customers/1234567890/googleAds:searchStream",
      bodyIncludes: ["FROM change_event"],
      status: 403,
      body: {
        error: {
          code: 403,
          message: "The caller does not have permission",
          status: "PERMISSION_DENIED",
          details: [
            {
              "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
              errors: [
                { errorCode: { authorizationError: "USER_PERMISSION_DENIED" }, message: "denied" },
              ],
            },
          ],
        },
      },
    };
    // Through a configured manager, so a refusal isn't retried through other customers.
    const ctx = testContext({
      config: { ...config, loginCustomerId: "9876543210" },
      credentials,
      http: replay([denied] as BodyRecording[]).http,
      accountTimeZone: ZONE,
    });
    const result = await runSync(connector, "change_events", ctx, new MemoryDestination(), {
      today: "2026-12-07",
      mode: "incremental",
      state: null,
      now: () => "2026-12-07T12:00:00.000Z",
      sleep: async () => {},
    });
    expect(result.error).toBeUndefined();
    expect(changeLogAccess(result.state.cursor)).toEqual({ ok: false, denied: ["change_event"] });
    expect(changeLogAccess(null)).toEqual({ ok: true });
  });
});
