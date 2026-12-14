import type { Module, ReportDefinition } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import { proposalChanges } from "../lib/report-proposal.ts";

const title = (m: Module) => m.title ?? m.id;

const current: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        { id: "kpis", type: "kpis", title: "Headline", metrics: ["revenue", "orders"] },
        { id: "note", type: "text", title: "Notes", body: "Hello" },
      ],
    },
    { id: "paid", name: "Paid", modules: [{ id: "spend", type: "kpis", metrics: ["spend"] }] },
  ],
};

describe("proposalChanges", () => {
  it("says nothing changed for the same definition", () => {
    expect(proposalChanges(current, current, title)).toEqual({ changes: [], startingValues: [] });
  });

  it("lists starting values apart from the changes", () => {
    const proposed: ReportDefinition = {
      ...current,
      controls: current.controls.map((c) =>
        c.type === "date_range" ? { ...c, default: "last_7_days" } : c,
      ),
    };
    expect(proposalChanges(current, proposed, title)).toEqual({
      changes: [],
      startingValues: ["Starts the dates differently"],
    });
  });

  it("names added, changed, moved and removed tabs, modules and controls", () => {
    const [summary, paid] = current.tabs;
    if (!summary || !paid) throw new Error("fixture");
    const proposed: ReportDefinition = {
      ...current,
      controls: [
        ...current.controls.map((c) => (c.type === "compare" ? { ...c, interactive: false } : c)),
        { id: "f", type: "filter", dimension: "platform", default: [], interactive: true },
      ],
      tabs: [
        {
          ...summary,
          name: "At a glance",
          modules: [
            { id: "kpis", type: "kpis", title: "Headline", metrics: ["revenue"] },
            { id: "spend", type: "kpis", metrics: ["spend"] },
          ],
        },
        { id: "email", name: "Email", modules: [{ id: "sent", type: "kpis", metrics: ["sends"] }] },
      ],
    };
    expect(proposalChanges(current, proposed, title).changes).toEqual([
      "Changes the comparison",
      "Adds the filter on platform",
      "Renames the Summary tab to At a glance",
      "Changes Headline on At a glance",
      "Moves spend to At a glance",
      "Adds the Email tab",
      "Removes Notes from Summary",
      "Removes the Paid tab",
    ]);
  });

  it("says a moved module changed too, and ignores key order", () => {
    const [summary, paid] = current.tabs;
    if (!summary || !paid) throw new Error("fixture");
    const proposed: ReportDefinition = {
      ...current,
      tabs: [
        {
          ...summary,
          // The same module, its keys in another order.
          modules: [
            { metrics: ["revenue", "orders"], title: "Headline", type: "kpis", id: "kpis" },
            ...summary.modules.slice(1),
          ],
        },
        { ...paid, modules: [] },
        { id: "more", name: "More", modules: [{ id: "spend", type: "kpis", metrics: ["clicks"] }] },
      ],
    };
    expect(proposalChanges(current, proposed, title).changes).toEqual([
      "Adds the More tab",
      "Moves spend to More",
      "Changes spend on More",
    ]);
  });

  it("asks about a starting value even when its control changed too", () => {
    const proposed: ReportDefinition = {
      ...current,
      controls: current.controls.map((c) =>
        c.type === "date_range" ? { ...c, default: "last_7_days", interactive: false } : c,
      ),
    };
    expect(proposalChanges(current, proposed, title)).toEqual({
      changes: ["Changes the dates"],
      startingValues: ["Starts the dates differently"],
    });
  });

  it("notices a reorder of tabs and of modules", () => {
    const [summary, paid] = current.tabs;
    if (!summary || !paid) throw new Error("fixture");
    const proposed: ReportDefinition = {
      ...current,
      tabs: [paid, { ...summary, modules: [...summary.modules].reverse() }],
    };
    expect(proposalChanges(current, proposed, title).changes).toEqual([
      "Reorders Summary",
      "Reorders the tabs",
    ]);
  });
});
