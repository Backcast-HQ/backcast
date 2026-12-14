import { describe, expect, it } from "vitest";
import { feedsByConnection } from "../lib/custom-metrics.ts";

const source = (id: string, name: string, inReports = true, header = "Spend ($)") => ({
  id,
  name,
  provider: "sheets",
  inReports,
  header,
});

describe("feedsByConnection", () => {
  it("lists each connection's custom metrics, and what each is summed with", () => {
    const feeds = feedsByConnection([
      {
        metric: "custom.spend",
        connections: [
          source("a", "Agency sheet"),
          source("b", "Offline sheet", true, "spend"),
          source("c", "Paused sheet", false),
        ],
      },
      { metric: "custom.calls", connections: [source("a", "Agency sheet", true, "Calls")] },
    ]);
    expect(feeds.get("a")).toEqual([
      { metric: "custom.spend", header: "Spend ($)", summedWith: ["Offline sheet"] },
      { metric: "custom.calls", header: "Calls", summedWith: [] },
    ]);
    expect(feeds.get("b")).toEqual([
      { metric: "custom.spend", header: "spend", summedWith: ["Agency sheet"] },
    ]);
    // Out of reports, nothing is summed with it, and it's in no one's sum.
    expect(feeds.get("c")).toEqual([
      { metric: "custom.spend", header: "Spend ($)", summedWith: [] },
    ]);
    expect(feeds.get("d")).toBeUndefined();
  });
});
