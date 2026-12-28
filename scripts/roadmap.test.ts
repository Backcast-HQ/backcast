import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRoadmap,
  mdxText,
  releaseHighlights,
  renderFeed,
  renderPage,
  summarize,
  toClosed,
  toItems,
  toReleases,
} from "./roadmap.mjs";

const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures/roadmap-github.json"), "utf8"),
);

describe("toItems", () => {
  const items = toItems(fixture.issues);

  it("keeps open issues labeled roadmap, never pull requests", () => {
    expect(items.map((i) => i.number).sort((a, b) => a - b)).toEqual([7, 12, 30, 41, 50, 53]);
  });

  it("reads stage, area, edition and votes from labels and reactions", () => {
    expect(items.find((i) => i.number === 41)).toEqual({
      number: 41,
      title: "Client portal under your own brand and domain",
      url: "https://github.com/Backcast-HQ/backcast/issues/41",
      summary: "Give each client a portal with your branding on your own domain.",
      stage: "later",
      area: "reports",
      edition: "pro",
      votes: 2,
    });
  });

  it("puts an item with no stage, or one it doesn't know, in later, with no area", () => {
    for (const n of [50, 53]) {
      const item = items.find((i) => i.number === n);
      expect(item?.stage).toBe("later");
      expect(item?.area).toBeNull();
      expect(item?.edition).toBe("core");
    }
  });

  it("sorts by votes, then by issue number", () => {
    expect(items.map((i) => i.number)).toEqual([30, 7, 12, 41, 53, 50]);
  });
});

describe("summarize", () => {
  it("takes the first paragraph that isn't a heading or a comment, without markup", () => {
    expect(summarize(fixture.issues[1].body)).toBe(
      "Read paid search and Shopping campaigns on Bing.",
    );
    expect(summarize(fixture.issues[2].body)).toBe(
      "A chat panel that answers questions on your own model and key.",
    );
    expect(summarize(null)).toBe("");
  });

  it("cuts a long paragraph at a word, and never inside a code span", () => {
    const long = `${"word ".repeat(60)}\`some code span\` end`;
    const out = summarize(long);
    expect(out.length).toBeLessThanOrEqual(281);
    expect(out.endsWith("…")).toBe(true);
    expect((out.match(/`/g) ?? []).length % 2).toBe(0);
    expect(summarize(`${"word ".repeat(54)}x \`a long code span here\``)).not.toMatch(/`/);
  });
});

describe("mdxText", () => {
  it("escapes everything MDX would read as JSX, an expression, a link or markup", () => {
    expect(mdxText("<b>{1+1}</b> [x](y) *a* _b_ #c | ! & ~")).toBe(
      "\\<b\\>\\{1+1\\}\\</b\\> \\[x\\]\\(y\\) \\*a\\* \\_b\\_ \\#c \\| \\! \\& \\~",
    );
  });

  it("keeps code spans as written, since MDX shows them literally", () => {
    expect(mdxText("set `a {b} <c>` now")).toBe("set `a {b} <c>` now");
  });

  it("shows bare web and email addresses as code, so they aren't linked", () => {
    expect(mdxText("see www.x.com, https://y.org/a`b and a@b.co")).toBe(
      "see `www.x.com,` `https://y.org/ab` and `a@b.co`",
    );
  });

  it("escapes a stray backtick and anything that would start a list", () => {
    expect(mdxText("a ` b")).toBe("a \\` b");
    expect(mdxText("- item")).toBe("\\- item");
    expect(mdxText("1. item")).toBe("1\\. item");
  });
});

describe("releaseHighlights", () => {
  it("lists minor changes' first sentences, not upgrade notes or patches", () => {
    expect(releaseHighlights(fixture.releases[0].body)).toEqual([
      "Show which sheets feed each custom metric, and warn when one is summed.",
      "Two optional host services: `brandAllowance` and `workspaceLinks`.",
    ]);
  });

  it("falls back to patch changes, without the dependency bumps", () => {
    expect(releaseHighlights(fixture.releases[1].body)).toEqual([
      "The sidebar fills the full height of every page.",
    ]);
  });
});

describe("toReleases", () => {
  it("shows the three newest published versions, by version number", () => {
    expect(toReleases(fixture.releases).map((r) => r.tag)).toEqual(["v0.10.0", "v0.9.0", "v0.8.0"]);
  });
});

describe("toClosed", () => {
  it("lists roadmap issues closed as done, newest first", () => {
    expect(toClosed(fixture.closedIssues).map((i) => i.number)).toEqual([5, 3]);
  });
});

describe("rendering", () => {
  const roadmap = buildRoadmap(fixture);

  it("renders the docs page", async () => {
    await expect(renderPage(roadmap)).toMatchFileSnapshot("fixtures/roadmap-page.mdx.snap");
  });

  it("renders the feed", async () => {
    await expect(renderFeed(roadmap)).toMatchFileSnapshot("fixtures/roadmap-feed.json.snap");
  });

  it("puts untrusted issue text on the page only escaped", () => {
    const page = renderPage(roadmap);
    expect(page).not.toContain("<script>");
    expect(page).not.toMatch(/(?<!\\)\{process/);
    expect(page).toContain("\\{process.exit\\(1\\)\\}");
    expect(page).not.toContain("](javascript:");
    expect(page).toContain("`a {b}`");
  });

  it("is the same whatever order GitHub lists things in", () => {
    const reversed = buildRoadmap({
      issues: [...fixture.issues].reverse(),
      closedIssues: [...fixture.closedIssues].reverse(),
      releases: [...fixture.releases].reverse(),
    });
    expect(renderPage(reversed)).toBe(renderPage(roadmap));
    expect(renderFeed(reversed)).toBe(renderFeed(roadmap));
  });

  it("has no link in a heading, which the docs make a link of its own", () => {
    const page = renderPage(roadmap);
    const headings = page.split("\n").filter((line) => /^#{1,6} /.test(line));
    expect(headings).toContain("### v0.10.0");
    expect(headings.filter((line) => line.includes("]("))).toEqual([]);
    expect(page).toContain(
      "[v0.10.0 release notes](https://github.com/Backcast-HQ/backcast/releases/tag/v0.10.0)",
    );
  });

  it("says so when a stage is empty", () => {
    const page = renderPage(buildRoadmap({ issues: [], closedIssues: [], releases: [] }));
    expect(page.match(/Nothing here yet\./g)).toHaveLength(3);
  });
});
