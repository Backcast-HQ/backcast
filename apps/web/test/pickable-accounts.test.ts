import { describe, expect, it } from "vitest";
import { providerSetup } from "../lib/connectors.ts";
import { pickableAccounts, picksByLogin } from "../lib/pickable-accounts.ts";

const LOGIN = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de0aa";
const OTHER = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de0bb";

describe("picksByLogin", () => {
  it("groups ticked accounts by login, keeping colons in account IDs", () => {
    const picks = picksByLogin([
      `${LOGIN}:properties/1`,
      `${OTHER}:sc-domain:example.com`,
      `${LOGIN}:properties/2`,
    ]);
    expect([...picks]).toEqual([
      [LOGIN, ["properties/1", "properties/2"]],
      [OTHER, ["sc-domain:example.com"]],
    ]);
  });

  it("drops anything that isn't a login and an account", () => {
    expect(picksByLogin(["", "no-colon", `${LOGIN}:`, "not-a-uuid:x", 7, null]).size).toBe(0);
  });
});

describe("pickableAccounts", () => {
  it("shows each account's ID, zone and currency, its days' zone, and whether it's connected", () => {
    const setup = providerSetup("google-ads");
    if (!setup) throw new Error("no Google Ads setup");
    const [a, b] = pickableAccounts(
      setup,
      [
        { id: "1", name: "One", timeZone: "America/New_York", currency: "USD" },
        { id: "2", name: "Two", timeZone: "America/Los_Angeles", currency: null },
      ],
      "America/New_York",
      new Set(["2"]),
    );
    expect(a).toEqual({
      id: "1",
      name: "One",
      detail: "1 · America/New York · USD",
      zoneNote: null,
      connected: null,
    });
    expect(b?.zoneNote).toBe(
      "Counts its days in America/Los Angeles, not the brand's America/New York.",
    );
    expect(b?.connected).toBe("other");
  });

  it("says when this very login already serves a connected account", () => {
    const setup = providerSetup("google-ads");
    if (!setup) throw new Error("no Google Ads setup");
    const listed = [
      { id: "1", name: "One", timeZone: "America/New_York", currency: "USD" },
      { id: "2", name: "Two", timeZone: "America/New_York", currency: "USD" },
      { id: "3", name: "Three", timeZone: "America/New_York", currency: "USD" },
    ];
    const picked = pickableAccounts(
      setup,
      listed,
      "America/New_York",
      new Set(["1", "2"]),
      new Set(["1"]),
    );
    expect(picked.map((a) => a.connected)).toEqual(["login", "other", null]);
  });
});
