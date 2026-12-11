import { keepsToLock, type Control } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import {
  addFilterControl,
  addTab,
  newDefinition,
  putControl,
  renameTab,
} from "../lib/report-edit.ts";

// The builder's locked mode offers only the controls' starting values (and the report's name, kept
// outside the definition). Each edit it offers must pass the lock the database keeps; the others
// must not.
describe("edits on a locked report", () => {
  const locked = addFilterControl(newDefinition(), "platform");
  const control = (type: Control["type"]): Control => {
    const found = locked.controls.find((c) => c.type === type);
    if (!found) throw new Error(`no ${type} control`);
    return found;
  };

  it("keeps to the lock when only a starting value changes", () => {
    const range = control("date_range");
    const compare = control("compare");
    const next = putControl(putControl(locked, { ...range, default: "last_7_days" } as Control), {
      ...compare,
      default: "previous_year",
    } as Control);
    expect(next).not.toEqual(locked);
    expect(keepsToLock(locked, next)).toBe(true);
  });

  it("refuses the edits the locked builder hides", () => {
    const range = control("date_range");
    const first = locked.tabs[0];
    if (!first) throw new Error("no tab");
    const flipped = putControl(locked, { ...range, interactive: !range.interactive });
    expect(keepsToLock(locked, flipped)).toBe(false);
    expect(keepsToLock(locked, addFilterControl(locked, "campaign_name"))).toBe(false);
    expect(keepsToLock(locked, addTab(locked, "More").definition)).toBe(false);
    expect(keepsToLock(locked, renameTab(locked, first.id, "Renamed"))).toBe(false);
  });
});
