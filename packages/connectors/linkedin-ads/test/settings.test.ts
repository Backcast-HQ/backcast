// LinkedIn's settings snapshot (ADR 0053): each campaign's status and daily budget (none for a
// campaign with only a total budget), every status read, with no ad group level and no bid type.
// Ids and values are made up.
import { runSync } from "@backcast/connectors-sdk";
import {
  MemoryDestination,
  type Recording,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, type SettingsRow, toSettingsRow } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

describe("linkedin settings snapshot", () => {
  it("keeps a daily budget exact in its own currency, and no total budget", () => {
    expect(
      toSettingsRow(
        { id: 600000001, status: "ACTIVE", dailyBudget: { amount: "50.00", currencyCode: "EUR" } },
        "2026-12-07",
        "USD",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "campaign",
      objectId: "600000001",
      campaignId: "600000001",
      status: "ACTIVE",
      dailyBudget: "50",
      currency: "EUR",
      bidStrategy: null,
    });
    expect(
      toSettingsRow(
        { id: "600000002", status: "PAUSED", totalBudget: { amount: "1500" } },
        "2026-12-07",
        "USD",
      ),
    ).toMatchObject({ dailyBudget: null, currency: null, status: "PAUSED" });
    expect(toSettingsRow({ status: "ACTIVE" }, "2026-12-07", "USD")).toBeNull();
  });

  it("reads every campaign of the account, page by page", async () => {
    const ctx = testContext({
      config: { adAccountId: "512345678" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: recordedHttp(recordings as Recording[]),
    });
    const dest = new MemoryDestination();
    const result = await runSync(connector, "settings_snapshot", ctx, dest, {
      today: "2026-12-07",
      mode: "incremental",
      state: null,
      now: () => "2026-12-07T12:00:00.000Z",
      sleep: async () => {},
    });
    expect(result.error).toBeUndefined();
    const rows = dest.rows(ctx.connectionId, "settings_snapshot") as unknown as SettingsRow[];
    expect(rows.map((r) => [r.objectId, r.status, r.dailyBudget, r.currency])).toEqual([
      ["600000001", "ACTIVE", "50", "USD"],
      ["600000002", "PAUSED", null, null],
      ["600000003", "COMPLETED", "25.5", "USD"],
    ]);
  });
});
