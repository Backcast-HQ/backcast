// The data_retention warning (ADR 0025): only when a limit is set and the range starts before it.
import { describe, expect, it } from "vitest";
import { retentionWarning } from "../src/query.ts";

const NOW = new Date("2026-12-10T12:00:00Z");

describe("retentionWarning", () => {
  it("says nothing when nothing is removed", () => {
    expect(retentionWarning("2020-01-01", null, NOW)).toBeNull();
    expect(retentionWarning("2025-12-01", 13, NOW)).toBeNull();
    expect(retentionWarning("2026-11-01", 13, NOW)).toBeNull();
  });

  it("names the limit and the first day kept when the range starts before it", () => {
    expect(retentionWarning("2025-11-30", 13, NOW)).toEqual({
      code: "data_retention",
      months: 13,
      removedBefore: "2025-12-01",
    });
    expect(retentionWarning("2024-01-01", 25, NOW)).toEqual({
      code: "data_retention",
      months: 25,
      removedBefore: "2024-12-01",
    });
  });

  it("reads the install's setting by default", () => {
    const before = process.env.BACKCAST_WH_RETENTION_MONTHS;
    try {
      process.env.BACKCAST_WH_RETENTION_MONTHS = "13";
      expect(retentionWarning("2025-01-01", undefined, NOW)?.months).toBe(13);
      delete process.env.BACKCAST_WH_RETENTION_MONTHS;
      expect(retentionWarning("2025-01-01", undefined, NOW)).toBeNull();
    } finally {
      if (before === undefined) delete process.env.BACKCAST_WH_RETENTION_MONTHS;
      else process.env.BACKCAST_WH_RETENTION_MONTHS = before;
    }
  });
});
