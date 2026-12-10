import { describe, expect, it } from "vitest";
import {
  keptFrom,
  loadFloors,
  retentionOn,
  RetentionSettingError,
  retentionSettings,
  retentionWarnings,
} from "../src/index.ts";

describe("retentionSettings", () => {
  it("keeps everything when unset or empty", () => {
    expect(retentionSettings({})).toEqual({ rawMonths: null, whMonths: null });
    const blank = { BACKCAST_RAW_RETENTION_MONTHS: " ", BACKCAST_WH_RETENTION_MONTHS: "" };
    expect(retentionSettings(blank)).toEqual({ rawMonths: null, whMonths: null });
    expect(retentionOn(retentionSettings({}))).toBe(false);
  });

  it("reads whole numbers of 13 or more", () => {
    const env = { BACKCAST_RAW_RETENTION_MONTHS: "13", BACKCAST_WH_RETENTION_MONTHS: " 36 " };
    expect(retentionSettings(env)).toEqual({ rawMonths: 13, whMonths: 36 });
    expect(retentionOn(retentionSettings(env))).toBe(true);
  });

  it("refuses anything under 13 months or over 1200, or not a whole number, naming the setting", () => {
    for (const value of ["12", "0", "-24", "13.5", "two years", "1e2", "1201", "99999999999"]) {
      expect(() => retentionSettings({ BACKCAST_WH_RETENTION_MONTHS: value })).toThrow(
        RetentionSettingError,
      );
    }
    expect(() => retentionSettings({ BACKCAST_RAW_RETENTION_MONTHS: "6" })).toThrow(
      /BACKCAST_RAW_RETENTION_MONTHS is "6".*from 13 to 1200/,
    );
    expect(retentionSettings({ BACKCAST_WH_RETENTION_MONTHS: "1200" }).whMonths).toBe(1200);
  });

  it("warns when wh keeps fewer than 25 months, and only then", () => {
    expect(retentionWarnings({ rawMonths: 13, whMonths: 24 })).toEqual([
      expect.stringMatching(/BACKCAST_WH_RETENTION_MONTHS is 24: year-over-year/),
    ]);
    expect(retentionWarnings({ rawMonths: 13, whMonths: 25 })).toEqual([]);
    expect(retentionWarnings({ rawMonths: 13, whMonths: null })).toEqual([]);
  });
});

describe("keptFrom", () => {
  it("keeps the current month and the N-1 complete months before it", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(keptFrom(13, now)).toBe("2025-12-01");
    expect(keptFrom(25, now)).toBe("2024-12-01");
    expect(keptFrom(null, now)).toBeNull();
  });

  it("counts in UTC, across year ends", () => {
    expect(keptFrom(13, new Date("2027-01-01T00:00:00Z"))).toBe("2026-01-01");
    expect(keptFrom(13, new Date("2026-12-31T23:59:59Z"))).toBe("2025-12-01");
    expect(keptFrom(14, new Date("2026-02-28T10:00:00Z"))).toBe("2025-01-01");
  });
});

describe("loadFloors", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  it("keeps everything with nothing set", () => {
    expect(loadFloors({ rawMonths: null, whMonths: null }, now)).toEqual({
      raw: null,
      wh: null,
      whGroups: null,
    });
  });

  it("loads wh from its own limit when raw keeps longer, or everything", () => {
    expect(loadFloors({ rawMonths: 36, whMonths: 13 }, now)).toEqual({
      raw: "2024-01-01",
      wh: "2025-12-01",
      whGroups: "2025-12-01",
    });
    expect(loadFloors({ rawMonths: null, whMonths: 13 }, now).wh).toBe("2025-12-01");
  });

  it("never clears a wh month raw can't refill when raw keeps fewer months", () => {
    expect(loadFloors({ rawMonths: 13, whMonths: 25 }, now)).toEqual({
      raw: "2025-12-01",
      wh: "2025-12-01",
      // Two days clear of raw's edge: a line's report day can be a day after its raw day.
      whGroups: "2025-12-03",
    });
    expect(loadFloors({ rawMonths: 13, whMonths: null }, now).wh).toBe("2025-12-01");
  });

  it("keeps group loads two days clear of raw's edge when the limits are equal", () => {
    // A line on raw's last dropped day can have its report day on wh's first kept day.
    expect(loadFloors({ rawMonths: 25, whMonths: 25 }, now)).toEqual({
      raw: "2024-12-01",
      wh: "2024-12-01",
      whGroups: "2024-12-03",
    });
  });
});
