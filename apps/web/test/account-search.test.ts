import { describe, expect, it } from "vitest";
import { matchesAccount } from "../lib/account-search.ts";

const account = {
  id: "1234567890",
  name: "Example Coffee – US",
  detail: "1234567890 · America/New York · USD",
};

describe("searching accounts", () => {
  it("matches everything when nothing is typed", () => {
    expect(matchesAccount(account, "")).toBe(true);
    expect(matchesAccount(account, "   ")).toBe(true);
  });

  it("matches every typed word, in any order and any case, in the name, ID or detail", () => {
    expect(matchesAccount(account, "coffee")).toBe(true);
    expect(matchesAccount(account, "US example")).toBe(true);
    expect(matchesAccount(account, "new york")).toBe(true);
    expect(matchesAccount(account, "coffee tea")).toBe(false);
  });

  it("matches an ID typed with or without its separators", () => {
    expect(matchesAccount(account, "123-456-7890")).toBe(true);
    expect(matchesAccount(account, "4567")).toBe(true);
    expect(matchesAccount({ ...account, id: "act_42" }, "act42")).toBe(true);
    expect(matchesAccount(account, "999")).toBe(false);
  });
});
