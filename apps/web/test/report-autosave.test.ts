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

  it("names a template's updates and its waiting proposals", () => {
    const template = { savedBy: null, templateVersion: 4, restoredFrom: null };
    expect(historyLabel({ ...template, version: null })).toBe("Template update: version 4");
    expect(historyLabel({ ...template, version: 7 })).toBe("Template update: version 7 published");
    // Detached (no version followed): nothing waits any more.
    expect(historyLabel({ ...template, version: null, proposedVersion: 4 })).toBe(
      "Template update: version 4",
    );
    expect(historyLabel({ ...template, version: null, proposedVersion: 4 }, 3)).toBe(
      "Template version 4, waiting for review",
    );
    // Once the report follows that version (Use it or Keep mine), it's a template update.
    expect(historyLabel({ ...template, version: null, proposedVersion: 4 }, 4)).toBe(
      "Template update: version 4",
    );
    // A member's restore of it is the member's.
    expect(
      historyLabel({ version: null, restoredFrom: "a", savedBy: "Sam", templateVersion: null }),
    ).toBe("Restored an earlier version");
  });
});

describe("historyWhen", () => {
  it("says when, and by whom when it's known", () => {
    const savedAt = "2026-12-10T18:05:00.000Z";
    expect(historyWhen({ savedAt, savedBy: "Sam" }, "en-US", "UTC")).toBe(
      "Dec 10, 2026, 6:05 PM by Sam",
    );
    expect(historyWhen({ savedAt, savedBy: null }, "en-US", "UTC")).toBe(
      "Dec 10, 2026, 6:05 PM by a removed member",
    );
    expect(historyWhen({ savedAt, savedBy: null, templateVersion: 4 }, "en-US", "UTC")).toBe(
      "Dec 10, 2026, 6:05 PM",
    );
  });
});
