import { describe, expect, it } from "vitest";
import { namedTitle, ownTitle } from "../lib/page-title.ts";

describe("a tab's title", () => {
  it("names the brand or workspace between the page and Backcast", () => {
    const { template, default: alone } = namedTitle("Acme & Co");
    expect(template.replace(/%s/g, "Overview")).toBe("Overview · Acme & Co · Backcast");
    expect(alone).toBe("Acme & Co · Backcast");
  });

  it("puts the page's title in once, whatever the name holds", () => {
    const title = namedTitle("100%s Cotton").template.replace(/%s/g, "Overview");
    expect(title.match(/Overview/g)).toHaveLength(1);
    expect(title).toContain("Cotton");
  });

  it("ends with a host's frame in place of Backcast, or with nothing after it", () => {
    const { template } = namedTitle("Acme", "Example Agency");
    expect(template.replace(/%s/g, "Reports")).toBe("Reports · Acme · Example Agency");
    expect(namedTitle("Example Agency", null).default).toBe("Example Agency");
    expect(ownTitle("Brands", "Example Agency", null).absolute).toBe("Brands · Example Agency");
  });
});
