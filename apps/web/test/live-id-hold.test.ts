import { checkLiveIds } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { providerName } from "../lib/connections.ts";
import { liveIdHoldMessage } from "../lib/live-id-hold.ts";

const reason = (held: number, missing: number, listed: number) => {
  const decision = checkLiveIds({ held, missing, listed });
  if (decision.safe) throw new Error("expected a hold");
  return decision.reason;
};

describe("a held weekly check's message", () => {
  it("names the stream's records and the platform", () => {
    expect(liveIdHoldMessage(reason(120, 24, 96), "deals", "HubSpot")).toBe(
      "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed.",
    );
    expect(liveIdHoldMessage(reason(9800, 9800, 0), "deals", "HubSpot")).toBe(
      "The weekly check of deals found no deals on HubSpot, though Backcast holds 9,800, so nothing was removed.",
    );
    expect(liveIdHoldMessage(reason(3, 3, 7), "deals", "HubSpot")).toBe(
      "The weekly check of deals found none of the 3 deals Backcast holds still on HubSpot, so nothing was removed.",
    );
  });

  it("names HubSpot as HubSpot", () => {
    expect(liveIdHoldMessage(reason(120, 24, 96), "deals", providerName("hubspot"))).toContain(
      "no longer on HubSpot",
    );
  });

  it("reads a stream's name as words", () => {
    expect(liveIdHoldMessage(reason(1, 1, 2), "marketing_emails", "HubSpot")).toBe(
      "The weekly check of marketing emails found the one record Backcast holds no longer on HubSpot, so nothing was removed.",
    );
  });
});
