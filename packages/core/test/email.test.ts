// Email helpers shared by the web app and the worker: a workspace's address for links, and the
// notice layout plugins send through (CR-22).
import { describe, expect, it } from "vitest";
import { noticeEmail, workspaceBaseUrl } from "../src/email.ts";

describe("workspaceBaseUrl", () => {
  const base = { BACKCAST_BASE_URL: "https://app.example.com" };

  it("puts the workspace on a path, or on its own subdomain", () => {
    expect(workspaceBaseUrl(base, "acme")).toBe("https://app.example.com/w/acme");
    expect(
      workspaceBaseUrl({ ...base, BACKCAST_WORKSPACE_DOMAIN: " .Example.com. " }, "acme"),
    ).toBe("https://acme.example.com");
  });

  it("trims a long run of dots quickly", () => {
    const dots = ".".repeat(100_000);
    const started = performance.now();
    expect(
      workspaceBaseUrl({ ...base, BACKCAST_WORKSPACE_DOMAIN: `${dots}example.com${dots}x` }, "a"),
    ).toBe(`https://a.example.com${dots}x`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("noticeEmail", () => {
  it("escapes every part and adds the button and footer", () => {
    const m = noticeEmail({
      to: "a@example.com",
      subject: "Hello",
      paragraphs: ["<b>bold</b>", "line one\nline two"],
      button: { label: "Go <now>", href: "https://example.com/?a=1&b=2" },
      footer: "Why you got this",
    });
    expect(m.text).toBe(
      "<b>bold</b>\n\nline one\nline two\n\nGo <now>: https://example.com/?a=1&b=2\n\nWhy you got this",
    );
    expect(m.html).toContain("<p>&lt;b&gt;bold&lt;/b&gt;</p>");
    expect(m.html).toContain("line one<br>line two");
    expect(m.html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(m.html).toContain("Go &lt;now&gt;");
    expect(m.html).not.toContain("<b>");
  });
});
