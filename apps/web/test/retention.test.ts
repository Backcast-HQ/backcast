// What pages say for days the data retention setting removed (ADR 0025).
import { describe, expect, it } from "vitest";
import {
  changeCaveat,
  comparedRemovedFor,
  dayText,
  emptyLabel,
  removedByRetention,
  removedFor,
  removedLabel,
} from "../lib/retention.ts";

const removed = { months: 13, removedBefore: "2025-12-01" };

describe("data retention wording", () => {
  it("reads the warning in the API's shape and the semantic layer's", () => {
    expect(
      removedByRetention([
        { code: "time_zone_mismatch", connection_id: "c", time_zone: "UTC" },
        { code: "data_retention", months: 13, removed_before: "2025-12-01" },
      ]),
    ).toEqual(removed);
    expect(
      removedByRetention([{ code: "data_retention", months: 13, removedBefore: "2025-12-01" }]),
    ).toEqual(removed);
    expect(removedByRetention([])).toBeNull();
  });

  it("says why a period has no data only when retention removed all of it", () => {
    expect(removedLabel(13)).toBe("Removed by the data retention setting (13 months)");
    expect(emptyLabel(removed, "2025-11-30")).toBe(
      "Removed by the data retention setting (13 months)",
    );
    expect(emptyLabel(removed, "2025-12-01")).toBe("No data");
    expect(emptyLabel(null, "2020-01-01")).toBe("No data");
    expect(removedFor(removed, "2025-12-31")).toBeUndefined();
  });

  it("names the compared period when that's the one removed", () => {
    expect(comparedRemovedFor(removed, "2025-11-30")).toBe(
      "Compared period removed by the data retention setting (13 months)",
    );
    expect(comparedRemovedFor(removed, "2025-12-01")).toBeUndefined();
    expect(comparedRemovedFor(null, "2020-01-01")).toBeUndefined();
  });

  it("holds back a change when either period is partly removed", () => {
    const kept = { from: "2025-12-01", to: "2025-12-31" };
    const partly = { from: "2025-11-15", to: "2025-12-14" };
    const gone = { from: "2025-11-01", to: "2025-11-30" };
    expect(changeCaveat(removed, kept, partly)).toBe(
      "Compared period partly removed by the data retention setting (13 months)",
    );
    expect(changeCaveat(removed, partly, undefined)).toBe(
      "Partly removed by the data retention setting (13 months)",
    );
    // A wholly removed period has no value, and says so where the value goes.
    expect(changeCaveat(removed, kept, gone)).toBeUndefined();
    expect(changeCaveat(removed, kept, kept)).toBeUndefined();
    expect(changeCaveat(null, partly, partly)).toBeUndefined();
  });

  it("writes a day in full", () => {
    expect(dayText("2025-12-01", "en-US")).toBe("Dec 1, 2025");
  });
});
