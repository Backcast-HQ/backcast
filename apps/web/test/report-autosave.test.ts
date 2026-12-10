import { describe, expect, it } from "vitest";
import { autosaveDue, historyLabel, historyWhen } from "../lib/report-autosave.ts";

describe("autosaveDue", () => {
  const ready = {
    dirty: true,
    saving: false,
    stopped: false,
    name: "Monthly",
    valid: true,
    failed: false,
  };

  it("saves edits that can be saved", () => {
    expect(autosaveDue(ready)).toBe(true);
  });

  it("waits with nothing to save, or while a save is on its way", () => {
    expect(autosaveDue({ ...ready, dirty: false })).toBe(false);
    expect(autosaveDue({ ...ready, saving: true })).toBe(false);
  });

  it("waits for the next edit after a failed save, rather than retrying every second", () => {
    expect(autosaveDue({ ...ready, failed: true })).toBe(false);
  });

  it("stops after a conflict, so the edits stay on the page", () => {
    expect(autosaveDue({ ...ready, stopped: true })).toBe(false);
  });

  it("leaves a report that can't be saved yet for the person", () => {
    expect(autosaveDue({ ...ready, valid: false })).toBe(false);
    expect(autosaveDue({ ...ready, name: "  " })).toBe(false);
  });
});

describe("historyLabel", () => {
  it("names a publish, a restore and a save", () => {
    expect(historyLabel({ version: 3, restoredFrom: null })).toBe("Version 3 published");
    expect(historyLabel({ version: null, restoredFrom: "a" })).toBe("Restored an earlier version");
    expect(historyLabel({ version: null, restoredFrom: null })).toBe("Draft saved");
  });
});

describe("historyWhen", () => {
  it("says when, and by whom when it's known", () => {
    const savedAt = "2026-12-10T18:05:00.000Z";
    expect(historyWhen({ savedAt, savedBy: "Sam" }, "en-US", "UTC")).toBe(
      "Dec 10, 2026, 6:05 PM by Sam",
    );
    expect(historyWhen({ savedAt, savedBy: null }, "en-US", "UTC")).toBe("Dec 10, 2026, 6:05 PM");
  });
});
