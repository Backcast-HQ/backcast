import { describe, expect, it } from "vitest";
import { readPage } from "../lib/assistant/page-context.ts";
import { OAUTH_OUTCOMES } from "../lib/oauth-copy.ts";
import { ownValue } from "../lib/own-value.ts";

const BRAND = "11111111-1111-4111-8111-111111111111";
/** What every object has, and so what a made-up address can name. */
const ODD = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];

describe("a table looked up by something in an address", () => {
  it("answers only what it has", () => {
    expect(ownValue(OAUTH_OUTCOMES, "denied")).toBe(OAUTH_OUTCOMES.denied);
    for (const key of [...ODD, "nothing", undefined, ["denied"]]) {
      expect(ownValue(OAUTH_OUTCOMES, key)).toBeUndefined();
    }
  });

  it("names no page of a brand's for one it hasn't got", () => {
    expect(readPage(`/b/${BRAND}/fields`, BRAND)).toEqual({ name: "Fields" });
    for (const page of ODD) expect(readPage(`/b/${BRAND}/${page}`, BRAND)).toBeNull();
  });
});
