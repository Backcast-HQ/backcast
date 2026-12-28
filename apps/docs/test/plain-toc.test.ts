import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { plainToc } from "../lib/plain-toc.ts";

describe('"On this page"', () => {
  it("keeps a heading's words and marks, without a link in them", () => {
    const [version, code] = plainToc([
      { depth: 3, url: "#v090", title: h("a", { href: "https://example.com/v0.9.0" }, "v0.9.0") },
      { depth: 2, url: "#run", title: h(Fragment, null, "Run ", h("code", null, "pnpm dev")) },
    ]);
    expect(renderToStaticMarkup(version?.title)).toBe("v0.9.0");
    expect(version?.url).toBe("#v090");
    expect(renderToStaticMarkup(code?.title)).toBe("Run <code>pnpm dev</code>");
  });
});
