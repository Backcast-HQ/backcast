import { describe, expect, it } from "vitest";
import { plainAddress } from "../src/address.ts";

describe("an address as it's compared", () => {
  it("is trimmed and lowercase", () => {
    expect(plainAddress(" Ada@Example.COM ")).toBe("ada@example.com");
    // Outside ASCII, and staying there.
    expect(plainAddress("JOSÉ@example.com")).toBe("josé@example.com");
    expect(plainAddress("用户@例子.com")).toBe("用户@例子.com");
  });

  it("is refused when it would turn into another", () => {
    // The Kelvin sign, a dotted capital I, a full-width letter, a ligature and a small capital at.
    for (const raw of [
      "Kate@example.com",
      "İda@example.com",
      "ａda@example.com",
      "ﬁn@example.com",
      "ada﹫example.com",
    ]) {
      expect(plainAddress(raw), raw).toBeNull();
    }
    for (const raw of [undefined, null, 7, {}]) expect(plainAddress(raw)).toBeNull();
  });
});
