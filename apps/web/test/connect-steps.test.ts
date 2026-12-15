import { describe, expect, it } from "vitest";
import { connectStepText, connectStepTitle } from "../lib/connect-steps.ts";

describe("connect steps", () => {
  it("says the step out of three", () => {
    expect(connectStepText(1)).toBe("Step 1 of 3");
    expect(connectStepText(3)).toBe("Step 3 of 3");
  });

  it("adds the step to the page's title", () => {
    expect(connectStepTitle("Connect Klaviyo", 2)).toBe("Connect Klaviyo, step 2 of 3");
  });
});
