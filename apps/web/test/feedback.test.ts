// "Send feedback" and a host's feedback service, through a fake plugin: what the host is told, who is
// offered it, and that a host that fails never sends anyone to the public issue instead.
import { definePlugin, type BackcastPlugin, type HostServices } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_ISSUES, feedbackPage, pageInWorkspace } from "../lib/feedback-page.ts";
import type { WorkspaceContext } from "../lib/workspace.ts";

const at = vi.hoisted(() => ({
  plugins: [] as unknown[],
  operating: null as unknown,
  custom: null as unknown,
}));
vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: at.plugins }));
vi.mock("../lib/operate-as.ts", () => ({ currentOperateAs: async () => at.operating }));
vi.mock("../lib/workspace-session.ts", () => ({ currentCustomHost: async () => at.custom }));

const BRAND = "22222222-2222-4222-8222-222222222222";
const REPORT = "33333333-3333-4333-8333-333333333333";
const ctx = (role = "member") =>
  ({
    user: { id: "u1", email: "ada@example.com", name: "Ada" },
    workspace: { id: "w1", slug: "acme", name: "Acme & Co", role },
  }) as unknown as WorkspaceContext;

/** The library, fresh, with a host that has this service, or none. */
async function withHost(feedback?: HostServices["feedback"]) {
  vi.resetModules();
  at.plugins.length = 0;
  if (feedback) {
    at.plugins.push(
      definePlugin({ name: "host", services: { feedback } }) satisfies BackcastPlugin,
    );
  }
  return import("../lib/feedback.ts");
}

beforeEach(() => {
  at.operating = null;
  at.custom = null;
  vi.unstubAllEnvs();
  vi.spyOn(console, "error").mockReset();
});

describe("the page someone was on", () => {
  it("is its path in the workspace, on any host", () => {
    expect(pageInWorkspace("/w/acme", "acme")).toBe("/");
    expect(pageInWorkspace("/w/acme/health", "acme")).toBe("/health");
    expect(pageInWorkspace("/health", "acme")).toBe("/health");
    expect(pageInWorkspace("/w/acme-2/health", "acme")).toBe("/w/acme-2/health");
  });

  it("names the brand and the report", () => {
    expect(feedbackPage("/health")).toEqual({ page: "/health" });
    const page = `/b/${BRAND}/reports/${REPORT}/edit`;
    expect(feedbackPage(page)).toEqual({ page, brandId: BRAND, reportId: REPORT });
    expect(feedbackPage(`/b/${BRAND}`)).toEqual({ page: `/b/${BRAND}`, brandId: BRAND });
  });

  it.each([
    "/b/1?q=secret",
    "/health#x",
    "//evil.example",
    "https://evil.example/",
    "/a customer's name",
    "/a%20name",
    `/${"x".repeat(400)}`,
    ["/health"],
    undefined,
  ])("is nothing for %s", (from) => {
    expect(feedbackPage(from)).toEqual({ page: "/" });
  });
});

describe("where feedback goes", () => {
  it("is a public issue without a host, saying nothing of them", async () => {
    const { feedbackUrl, hostTakesFeedback } = await withHost();
    expect(hostTakesFeedback()).toBe(false);
    expect(await feedbackUrl(ctx(), `/b/${BRAND}`)).toBe(FEEDBACK_ISSUES);
  });

  it("is the host's page, told where they were and nothing else", async () => {
    vi.stubEnv("BACKCAST_VERSION", "0.24.0");
    const service = vi.fn(() => ({ href: "https://host.example/feedback" }));
    const { feedbackUrl, hostTakesFeedback } = await withHost(service);
    expect(hostTakesFeedback()).toBe(true);
    expect(await feedbackUrl(ctx("admin"), `/b/${BRAND}`)).toBe("https://host.example/feedback");
    expect(service.mock.calls).toEqual([
      [
        { id: "w1", slug: "acme" },
        { userId: "u1", role: "admin" },
        { page: `/b/${BRAND}`, brandId: BRAND, appVersion: "0.24.0" },
      ],
    ]);
  });

  it.each<[string, HostServices["feedback"]]>([
    ["throws", () => Promise.reject(new Error("down"))],
    ["gives a script", () => ({ href: "javascript:alert(1)" })],
    ["gives another host's path", () => ({ href: "//evil.example" })],
    ["gives nothing", () => undefined as unknown as { href: string }],
  ])("is nowhere when the host %s, never the public issue", async (_, service) => {
    const { feedbackUrl } = await withHost(service);
    expect(await feedbackUrl(ctx(), "/")).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("who is offered it", () => {
  it("is the team, as themselves, off a custom domain", async () => {
    const { offersFeedback } = await withHost();
    for (const role of ["owner", "admin", "member"]) {
      expect(await offersFeedback(ctx(role))).toBe(true);
    }
    expect(await offersFeedback(ctx("client"))).toBe(false);
    at.operating = { user: {} };
    expect(await offersFeedback(ctx())).toBe(false);
    at.operating = null;
    at.custom = { host: "reports.agency.example" };
    expect(await offersFeedback(ctx())).toBe(false);
  });
});
