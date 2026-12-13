import { checkDefinition, type ReportDefinition } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import { startChoices } from "../lib/report-start.ts";
import {
  addTemplateTab,
  savedTemplateId,
  templateChoices,
  templateDefinition,
  YOUR_TEMPLATES,
} from "../lib/report-templates.ts";

// A saved page whose controls have their own ids: its modules ignore the date range (taking their
// own) and a filter by platform.
const page: ReportDefinition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
    { id: "by-platform", type: "filter", dimension: "platform", default: [], interactive: true },
    { id: "by-channel", type: "filter", dimension: "channel", default: [], interactive: true },
  ],
  tabs: [
    {
      id: "paid",
      name: "Paid media",
      modules: [
        {
          id: "year",
          type: "kpis",
          metrics: ["spend"],
          ignore_controls: ["dates", "by-platform", "by-channel"],
          range: "last_90_days",
        },
        { id: "spend", type: "kpis", metrics: ["clicks"] },
      ],
    },
  ],
};

const receiver: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_30_days", interactive: true },
    { id: "compare", type: "compare", default: "previous_year", interactive: true },
    { id: "platform", type: "filter", dimension: "platform", default: [], interactive: true },
  ],
  tabs: [
    { id: "paid", name: "Overview", modules: [{ id: "spend", type: "kpis", metrics: ["spend"] }] },
  ],
};

describe("templateChoices", () => {
  const saved = [
    { id: "a", kind: "tab" as const, name: "Paid", purpose: "", definition: page },
    { id: "b", kind: "report" as const, name: "Review", purpose: "For the QBR", definition: page },
    { id: "c", kind: "report" as const, name: "Broken", purpose: "", definition: { version: 9 } },
  ];

  it("lists the workspace's templates under Your templates, leaving out unreadable ones", () => {
    const choices = templateChoices(saved);
    expect(choices.map((c) => [c.key, c.name, c.source, c.description])).toEqual([
      ["saved:a", "Paid", YOUR_TEMPLATES, "A page saved in this workspace."],
      ["saved:b", "Review", YOUR_TEMPLATES, "For the QBR"],
    ]);
  });

  it("follows the starters in New report's choices", () => {
    const choices = startChoices(
      { brandType: "online_store", dimensions: [] },
      new Set(),
      templateChoices(saved),
    );
    expect(choices.slice(-2).map((c) => [c.key, c.source])).toEqual([
      ["saved:a", YOUR_TEMPLATES],
      ["saved:b", YOUR_TEMPLATES],
    ]);
    expect(choices.filter((c) => !c.source).length).toBeGreaterThan(2);
  });
});

describe("savedTemplateId", () => {
  it("reads only saved: keys", () => {
    expect(savedTemplateId("saved:1234")).toBe("1234");
    expect(savedTemplateId("monthly")).toBeNull();
  });
});

describe("templateDefinition", () => {
  const whole: ReportDefinition = {
    ...page,
    tabs: [...page.tabs, { id: "more", name: "More", modules: [] }],
  };

  it("keeps the whole report, or one page with the report's controls", () => {
    expect(templateDefinition(whole, "report", "paid")).toBe(whole);
    const one = templateDefinition(whole, "tab", "more");
    expect(one?.tabs.map((t) => t.id)).toEqual(["more"]);
    expect(one?.controls).toEqual(page.controls);
    expect(templateDefinition(whole, "tab", "gone")).toBeNull();
  });
});

describe("addTemplateTab", () => {
  it("moves the page's control mentions onto the report's, and drops the ones it lacks", () => {
    const added = addTemplateTab(receiver, page);
    if (!added) throw new Error("not added");
    const tab = added.definition.tabs.at(-1);
    expect(tab?.id).not.toBe("paid");
    expect(added.id).toBe(tab?.id);
    expect(tab?.modules.map((m) => m.id)).toEqual(["year", "spend-2"]);
    // The date range and the platform filter map by kind and dimension; the channel filter and
    // the comparison the report lacks go.
    expect(tab?.modules[0]).toEqual({
      id: "year",
      type: "kpis",
      metrics: ["spend"],
      ignore_controls: ["range", "platform"],
      range: "last_90_days",
    });
    expect(checkDefinition(added.definition).ok).toBe(true);
  });

  it("ignores the report's extra filters when a module would filter too many dimensions", () => {
    const four: ReportDefinition = {
      version: 1,
      controls: [
        { id: "dates", type: "date_range", default: "last_month", interactive: true },
        { id: "vs", type: "compare", default: "previous_period", interactive: true },
      ],
      tabs: [
        {
          id: "fixed",
          name: "Fixed",
          modules: [
            {
              id: "narrow",
              type: "kpis",
              metrics: ["spend"],
              filters: ["region", "tier", "season", "market"].map((dimension) => ({
                dimension,
                values: ["a"],
              })),
            },
          ],
        },
      ],
    };
    const wide: ReportDefinition = {
      ...receiver,
      controls: [
        ...receiver.controls,
        {
          id: "campaign",
          type: "filter",
          dimension: "campaign_name",
          default: [],
          interactive: true,
        },
        { id: "region", type: "filter", dimension: "region", default: [], interactive: true },
      ],
    };
    const added = addTemplateTab(wide, four);
    if (!added) throw new Error("not added");
    // Four of its own plus region (already its own) and platform: campaign is the one ignored.
    expect(added.definition.tabs.at(-1)?.modules[0]).toMatchObject({
      ignore_controls: ["campaign"],
    });
    expect(checkDefinition(added.definition).ok).toBe(true);
  });

  it("mints fresh ids, so the same page can be added twice", () => {
    const once = addTemplateTab(receiver, page);
    const twice = once && addTemplateTab(once.definition, page);
    if (!twice) throw new Error("not added");
    const ids = twice.definition.tabs.flatMap((t) => [t.id, ...t.modules.map((m) => m.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(checkDefinition(twice.definition).ok).toBe(true);
  });
});
