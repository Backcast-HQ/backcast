import { BACKFILL_MAX_DAYS as WORKER_LIMIT } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  BACKFILL_MAX_DAYS,
  BACKFILL_PRESETS,
  backfillBounds,
  backfillForm,
  backfillProblem,
  presetRange,
} from "../lib/backfill.ts";

const TODAY = "2026-12-15";

describe("backfill requests", () => {
  it("allows what the worker allows: twelve months back, through yesterday", () => {
    expect(BACKFILL_MAX_DAYS).toBe(WORKER_LIMIT);
    expect(backfillBounds(TODAY)).toEqual({ min: "2025-12-15", max: "2026-12-14" });
  });

  it("offers quick choices that end yesterday and fit the limit", () => {
    expect(presetRange(30, TODAY)).toEqual({ from: "2026-11-15", to: "2026-12-14" });
    for (const p of BACKFILL_PRESETS) {
      const range = presetRange(p.days, TODAY);
      expect(backfillProblem(range.from, range.to, TODAY)).toBeNull();
    }
  });

  it("refuses a range backwards, reaching today, or older than twelve months", () => {
    expect(backfillProblem("2026-11-30", "2026-11-01", TODAY)).toMatch(/before the last/);
    expect(backfillProblem("2026-12-01", TODAY, TODAY)).toMatch(/yesterday/);
    expect(backfillProblem("2025-12-14", "2026-01-31", TODAY)).toMatch(/twelve months/);
    expect(backfillProblem("2026-12-14", "2026-12-14", TODAY)).toBeNull();
  });

  it("takes only dates and ids from the form", () => {
    const base = {
      slug: "demo",
      brandId: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002",
      connectionId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0121",
    };
    expect(backfillForm.safeParse({ ...base, from: "2026-11-01", to: "2026-11-30" }).success).toBe(
      true,
    );
    expect(backfillForm.safeParse({ ...base, from: "last month", to: "2026-11-30" }).success).toBe(
      false,
    );
  });
});
