// A host's report templates (ADR 0019, "Amendment: host templates"): checked like saved ones,
// listed after them, and failing open. The plugin list is mocked with a fake host service.
import { definePlugin, type BackcastPlugin, type HostTemplate } from "@backcast/plugin-api";
import type { ReportDefinition } from "@backcast/reporting";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hostTemplateChoices,
  MAX_HOST_TEMPLATES,
  hostTemplateId,
  templateChoices,
  YOUR_TEMPLATES,
} from "../lib/report-templates.ts";

const registered: BackcastPlugin[] = [];
vi.mock("@backcast/plugins", () => ({ plugins: registered }));

const report: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    { id: "one", name: "Overview", modules: [{ id: "a", type: "kpis", metrics: ["spend"] }] },
    { id: "two", name: "Paid", modules: [{ id: "b", type: "kpis", metrics: ["clicks"] }] },
  ],
};
const page: ReportDefinition = { ...report, tabs: report.tabs.slice(0, 1) };

const monthly: HostTemplate = {
  id: "monthly",
  version: 3,
  library: "Agency library",
  kind: "report",
  name: "Monthly review",
  purpose: "The report every brand gets each month.",
  definition: report,
  locked: false,
};
const overview: HostTemplate = {
  id: "overview_page",
  version: 1,
  library: "Agency library",
  kind: "tab",
  name: "Overview",
  definition: page,
  locked: false,
};

describe("hostTemplateChoices", () => {
  it("lists the host's templates under their library, with host: keys", () => {
    const { choices, dropped } = hostTemplateChoices([monthly, overview]);
    expect(dropped).toEqual([]);
    expect(choices.map((c) => [c.key, c.kind, c.source, c.name])).toEqual([
      ["host:monthly", "report", "Agency library", "Monthly review"],
      ["host:overview_page", "tab", "Agency library", "Overview"],
    ]);
    expect(choices[0]?.description).toBe("The report every brand gets each month.");
    expect(choices[1]?.description).toBe("A page from Agency library.");
    expect(hostTemplateId("host:monthly")).toBe("monthly");
    expect(hostTemplateId("saved:monthly")).toBeNull();
  });

  it("leaves out, with the reason, any template that fails the checks", () => {
    const bad: unknown[] = [
      { ...monthly, id: "Not An Id" },
      { ...monthly, id: "v0", version: 0 },
      { ...monthly, id: "noname", name: "  " },
      { ...monthly, id: "long", purpose: "x".repeat(501) },
      { ...monthly, id: "kind", kind: "dashboard" },
      { ...monthly, id: "broken", definition: { version: 1 } },
      { ...overview, id: "twotabs", definition: report },
      { ...overview, id: "lockedpage", locked: true },
      "not an object",
      monthly,
      { ...monthly, name: "Same id again" },
    ];
    const { choices, dropped } = hostTemplateChoices(bad);
    expect(choices.map((c) => c.key)).toEqual(["host:monthly"]);
    expect(dropped.map((d) => d.id)).toEqual([
      "Not An Id",
      "v0",
      "noname",
      "long",
      "kind",
      "broken",
      "twotabs",
      "lockedpage",
      "(no id)",
      "monthly",
    ]);
    expect(dropped.find((d) => d.id === "lockedpage")?.problems).toContain(
      "only a report can be locked",
    );
    expect(dropped.find((d) => d.id === "twotabs")?.problems).toContain(
      "a page has exactly one tab",
    );
    expect(dropped.at(-1)?.problems).toContain("another template has this id");
  });

  it("offers a locked report, saying so, with the id and version a report from it records", () => {
    const { choices, dropped } = hostTemplateChoices([
      { ...monthly, id: "kept", version: 3, locked: true },
      monthly,
    ]);
    expect(dropped).toEqual([]);
    expect(choices.map((c) => c.host)).toEqual([
      { id: "kept", version: 3, locked: true },
      { id: "monthly", version: monthly.version, locked: false },
    ]);
    expect(choices[0]?.description).toMatch(/Locked: reports made from it keep to it\.$/);
    expect(choices[1]?.description).not.toMatch(/Locked/);
  });

  it("takes no purpose, an empty one or a blank one as none", () => {
    const { choices, dropped } = hostTemplateChoices([
      { ...overview, id: "a", purpose: "" },
      { ...overview, id: "b", purpose: "   " },
      { ...overview, id: "c", purpose: null },
      { ...overview, id: "d", purpose: 12 },
    ]);
    expect(choices.map((c) => c.description)).toEqual([
      "A page from Agency library.",
      "A page from Agency library.",
      "A page from Agency library.",
    ]);
    expect(dropped.map((d) => d.id)).toEqual(["d"]);
  });

  it("keeps the workspace's own section to the workspace", () => {
    const { dropped } = hostTemplateChoices([{ ...monthly, library: "your Templates" }]);
    expect(dropped[0]?.problems).toEqual([
      "the library can't be \"Your templates\", the workspace's own section",
    ]);
  });

  it("drops a version a report couldn't record", () => {
    const { choices } = hostTemplateChoices([
      { ...monthly, id: "top", version: 2_147_483_647 },
      { ...monthly, id: "over", version: 2_147_483_648 },
    ]);
    expect(choices.map((c) => c.key)).toEqual(["host:top"]);
  });

  it("drops a valid template after an invalid one with the same id", () => {
    const { choices, dropped } = hostTemplateChoices([{ ...monthly, version: 0 }, monthly]);
    expect(choices).toEqual([]);
    expect(dropped.map((d) => d.problems[0])).toEqual([
      "the version is a whole number from 1 to 2147483647",
      "another template has this id",
    ]);
  });

  it(`takes at most ${MAX_HOST_TEMPLATES} templates from a host`, () => {
    const many = Array.from({ length: MAX_HOST_TEMPLATES + 3 }, (_, i) => ({
      ...overview,
      id: `page_${i}`,
    }));
    const { choices, dropped } = hostTemplateChoices(many);
    expect(choices).toHaveLength(MAX_HOST_TEMPLATES);
    expect(dropped).toEqual([
      { id: "(3 more)", problems: [`a host offers at most ${MAX_HOST_TEMPLATES} templates`] },
    ]);
  });

  it("follows the workspace's own templates", () => {
    const host = hostTemplateChoices([monthly]).choices;
    const all = templateChoices(
      [{ id: "s1", kind: "report", name: "Ours", purpose: "", definition: report }],
      host,
    );
    expect(all.map((c) => c.source)).toEqual([YOUR_TEMPLATES, "Agency library"]);
  });
});

describe("hostReportTemplates", () => {
  const workspace = { id: "w1", slug: "acme" };
  const brand = { id: "b1", businessType: "online_store" as const };

  beforeEach(() => {
    vi.resetModules();
    registered.length = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers none without a host service", async () => {
    const { hostReportTemplates } = await import("../lib/plugins.ts");
    await expect(hostReportTemplates(workspace, brand)).resolves.toEqual([]);
  });

  it("asks the host for the workspace and brand, and keeps what passes the checks", async () => {
    const asked: unknown[] = [];
    registered.push(
      definePlugin({
        name: "fake-host",
        services: {
          reportTemplates: (w, b) => {
            asked.push(w, b);
            return [monthly, { ...overview, id: "Bad Id" }];
          },
        },
      }),
    );
    const { hostReportTemplates } = await import("../lib/plugins.ts");
    const choices = await hostReportTemplates(workspace, brand);
    expect(choices.map((c) => c.key)).toEqual(["host:monthly"]);
    expect(asked).toEqual([workspace, brand]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"Bad Id" was left out'));
  });

  it("fails open when the host throws", async () => {
    registered.push(
      definePlugin({
        name: "fake-host",
        services: {
          reportTemplates: () => {
            throw new Error("library down");
          },
        },
      }),
    );
    const { hostReportTemplates } = await import("../lib/plugins.ts");
    await expect(hostReportTemplates(workspace, brand)).resolves.toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("hostReportTemplates, failing open", () => {
  const workspace = { id: "w1", slug: "acme" };
  const brand = { id: "b1", businessType: "online_store" as const };

  beforeEach(() => {
    vi.resetModules();
    registered.length = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers none when the host doesn't answer within two seconds", async () => {
    vi.useFakeTimers();
    registered.push(
      definePlugin({
        name: "fake-host",
        services: { reportTemplates: () => new Promise<HostTemplate[]>(() => {}) },
      }),
    );
    const { hostReportTemplates } = await import("../lib/plugins.ts");
    const answer = hostReportTemplates(workspace, brand);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(answer).resolves.toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      "The host's reportTemplates service failed:",
      expect.objectContaining({ message: expect.stringMatching(/took longer than 2000 ms/) }),
    );
  });

  it("offers none when a template can't even be read, rather than failing the page", async () => {
    const hostile = {
      get id(): string {
        throw new Error("no id for you");
      },
    };
    registered.push(
      definePlugin({
        name: "fake-host",
        services: { reportTemplates: () => [hostile as unknown as HostTemplate] },
      }),
    );
    const { hostReportTemplates } = await import("../lib/plugins.ts");
    await expect(hostReportTemplates(workspace, brand)).resolves.toEqual([]);
  });
});

describe("hostTemplateFor", () => {
  const workspace = { id: "w1", slug: "acme" };
  const brand = { id: "b1", businessType: "online_store" as const };

  beforeEach(() => {
    vi.resetModules();
    registered.length = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("asks again, so a report is made from the host's current version", async () => {
    let answer: HostTemplate[] = [monthly];
    registered.push(
      definePlugin({ name: "fake-host", services: { reportTemplates: () => answer } }),
    );
    const { hostReportTemplates, hostTemplateFor } = await import("../lib/plugins.ts");
    const listed = await hostReportTemplates(workspace, brand);
    expect(listed[0]?.definition.tabs).toHaveLength(2);
    answer = [{ ...monthly, version: 4, definition: page }];
    const chosen = await hostTemplateFor(workspace, brand, "host:monthly");
    expect(chosen?.definition.tabs).toHaveLength(1);
  });

  it("finds nothing once the host stops offering it, or fails", async () => {
    let fail = false;
    registered.push(
      definePlugin({
        name: "fake-host",
        services: {
          reportTemplates: () => {
            if (fail) throw new Error("down");
            return [overview];
          },
        },
      }),
    );
    const { hostTemplateFor } = await import("../lib/plugins.ts");
    await expect(hostTemplateFor(workspace, brand, "host:monthly")).resolves.toBeNull();
    fail = true;
    await expect(hostTemplateFor(workspace, brand, "host:overview_page")).resolves.toBeNull();
  });
});
