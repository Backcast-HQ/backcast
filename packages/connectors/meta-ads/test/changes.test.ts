// Campaign changes from Meta (ADR 0053): activities become change rows dated in the account's zone,
// kinds read from the event type, plain old and new values kept and audiences never; budgets read
// from the smallest unit exactly; and a refused activity log lands nothing and says so in the
// cursor, so the settings snapshot is compared instead. Activities are made up.
import { runSync } from "@backcast/connectors-sdk";
import {
  MemoryDestination,
  type Recording,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  activityParams,
  budgetAmount,
  connector,
  dayStartSeconds,
  toChangeEventRows,
  toSettingsRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

const ZONE = "America/Denver";

describe("meta ad account activities", () => {
  it("asks for the account's days and never the actor", () => {
    // Midnight in Denver on December 1 is 07:00 UTC.
    expect(dayStartSeconds("2026-12-01", ZONE)).toBe(Date.parse("2026-12-01T07:00:00Z") / 1000);
    const params = activityParams({ from: "2026-12-01", to: "2026-12-07" }, ZONE);
    expect(params.until).toBe(String(Date.parse("2026-12-08T07:00:00Z") / 1000 - 1));
    expect(params.fields).not.toMatch(/actor/);
  });

  it("turns activities into change rows", () => {
    const recording = (recordings as Recording[]).find(
      (r) => r.url.includes("/activities?") && r.url.includes("since=1796108400"),
    );
    const items = (recording?.body as { data: unknown[] }).data;
    const rows = toChangeEventRows(items, ZONE);
    expect(
      rows.map((r) => [
        r.date,
        r.level,
        r.changeKind,
        r.campaignId ?? r.adGroupId ?? r.adId,
        r.oldValue,
        r.newValue,
      ]),
    ).toEqual([
      ["2026-12-02", "ad_group", "budget", "23850000000000101", "5000", "8000"],
      // 22:40 UTC on the 3rd is still the 3rd in Denver.
      ["2026-12-03", "campaign", "status", "23850000000000001", "Active", "Paused"],
      // An audience's details are never kept.
      ["2026-12-05", "ad_group", "targeting", "23850000000000102", null, null],
      ["2026-12-06", "ad", "status", "23850000000001001", null, "CREATED"],
    ]);
    expect(new Set(rows.map((r) => r.eventId)).size).toBe(4);
    // Two alike in one second are numbered, so each keeps an id of its own.
    const twice = toChangeEventRows([items[0], items[0]], ZONE);
    expect(twice.map((r) => r.eventId.endsWith("|2"))).toEqual([false, true]);
  });

  it("reads budgets from the currency's smallest unit exactly", () => {
    expect(budgetAmount("15000", "USD")).toBe("150");
    expect(budgetAmount("2550", "USD")).toBe("25.5");
    expect(budgetAmount("5", "USD")).toBe("0.05");
    expect(budgetAmount("3000", "JPY")).toBe("3000");
    expect(budgetAmount("0", "USD")).toBeNull();
    expect(budgetAmount(undefined, "USD")).toBeNull();
    expect(
      toSettingsRow(
        { id: "2", campaign_id: "1", status: "ACTIVE", daily_budget: "2550" },
        "ad_group",
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "2",
      campaignId: "1",
      status: "ACTIVE",
      dailyBudget: "25.5",
      currency: "USD",
      bidStrategy: null,
    });
  });

  it("lands nothing and says so when the activity log is refused", async () => {
    const base = (recordings as Recording[]).find((r) => r.url.includes("/activities?"));
    const refused = (recordings as Recording[])
      .filter((r) => r.url.includes("/activities?"))
      .map((r) => ({
        ...r,
        status: 403,
        body: { error: { message: "(#200) Permissions error", type: "OAuthException", code: 200 } },
      }));
    expect(base).toBeDefined();
    const ctx = testContext({
      config: { adAccountId: "act_1234567890" },
      credentials: { accessToken: "demo-access-token" },
      http: recordedHttp(refused as Recording[]),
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
    expect(result.state.cursor).toBe(JSON.stringify({ denied: ["ads_read"] }));
  });
});
