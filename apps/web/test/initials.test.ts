import { describe, expect, it } from "vitest";
import { initials } from "../lib/initials.ts";

describe("initials", () => {
  it("takes the first letters of the first two words", () => {
    expect(initials("Example Store")).toBe("ES");
    expect(initials("north coast (demo)")).toBe("NC");
  });

  it("takes two letters from a single word", () => {
    expect(initials("Demo")).toBe("DE");
    expect(initials("x")).toBe("X");
  });

  it("handles letters beyond ASCII and names with no letters", () => {
    expect(initials("Évora Ölmühle")).toBe("ÉÖ");
    expect(initials("—")).toBe("?");
  });

  it("never splits a character, or a letter from its marks", () => {
    expect(initials("𠀋𠀌 shop")).toBe("𠀋S");
    expect(initials("𠀋𠀌")).toBe("𠀋𠀌");
    expect(initials("नमस्ते")).toBe("नम");
  });
});
