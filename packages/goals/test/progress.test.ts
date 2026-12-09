import { describe, expect, it } from "vitest";
import { assessTarget, measuredSpan, targetSpan, valueForSpan } from "../src/progress.ts";

const open = { startsOn: null, endsOn: null };

describe("targetSpan", () => {
  it("is this month or this quarter, in calendar terms", () => {
    expect(targetSpan("month", "2026-11-15", open)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(targetSpan("month", "2026-02-10", open)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(targetSpan("quarter", "2026-11-15", open)).toEqual({
      from: "2026-10-01",
      to: "2026-12-31",
    });
    expect(targetSpan("quarter", "2026-01-01", open)).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
    });
  });

  it("is cut to the owner's own dates", () => {
    expect(
      targetSpan("month", "2026-11-15", { startsOn: "2026-11-10", endsOn: "2026-11-20" }),
    ).toEqual({ from: "2026-11-10", to: "2026-11-20" });
  });

  it("is the last period run once the owner has ended, and the first before it starts", () => {
    expect(
      targetSpan("month", "2026-12-15", { startsOn: "2026-09-01", endsOn: "2026-11-30" }),
    ).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(targetSpan("quarter", "2026-12-15", { startsOn: "2027-02-10", endsOn: null })).toEqual({
      from: "2027-02-10",
      to: "2027-03-31",
    });
  });

  it("is the owner's whole run for a whole-period target, up to yesterday if it has no end", () => {
    expect(
      targetSpan("whole", "2026-11-15", { startsOn: "2026-09-01", endsOn: "2026-12-31" }),
    ).toEqual({ from: "2026-09-01", to: "2026-12-31" });
    expect(targetSpan("whole", "2026-11-15", { startsOn: "2026-09-01", endsOn: null })).toEqual({
      from: "2026-09-01",
      to: "2026-11-14",
      ongoing: true,
    });
    expect(targetSpan("whole", "2026-11-15", { startsOn: "2027-01-05", endsOn: null })).toEqual({
      from: "2027-01-05",
      to: "2027-01-05",
      ongoing: true,
    });
    expect(targetSpan("whole", "2026-11-15", open)).toBeNull();
  });
});

describe("measuredSpan", () => {
  const nov = { from: "2026-11-01", to: "2026-11-30" };
  it("stops at the last complete day, and is null before the first", () => {
    expect(measuredSpan(nov, "2026-11-14")).toEqual({ from: "2026-11-01", to: "2026-11-14" });
    expect(measuredSpan(nov, "2026-12-05")).toEqual(nov);
    expect(measuredSpan(nov, "2026-10-31")).toBeNull();
  });
});

describe("assessTarget", () => {
  const span = { from: "2026-11-01", to: "2026-11-30" };
  const half = { from: "2026-11-01", to: "2026-11-15" };
  const base = { span, measured: half, cumulative: true } as const;

  it("paces a cumulative target to reach along a straight line", () => {
    expect(assessTarget({ ...base, rule: "reach", target: 100, actual: 50 })).toEqual({
      status: "on_track",
      share: 0.5,
      expected: 50,
      elapsed: 0.5,
    });
    expect(assessTarget({ ...base, rule: "reach", target: 100, actual: 40 }).status).toBe(
      "off_track",
    );
  });

  it("keeps a budget on track while spend is at or under pace", () => {
    expect(assessTarget({ ...base, rule: "stay_below", target: 1000, actual: 450 }).status).toBe(
      "on_track",
    );
    expect(assessTarget({ ...base, rule: "stay_below", target: 1000, actual: 600 }).status).toBe(
      "off_track",
    );
  });

  it("judges a rate by its value as it stands, with no pace", () => {
    const rate = { ...base, cumulative: false };
    expect(assessTarget({ ...rate, rule: "reach", target: 4, actual: 4.2 })).toMatchObject({
      status: "on_track",
      share: null,
      expected: null,
    });
    expect(assessTarget({ ...rate, rule: "stay_above", target: 4, actual: 3.9 }).status).toBe(
      "off_track",
    );
    expect(assessTarget({ ...rate, rule: "stay_below", target: 30, actual: 25 }).status).toBe(
      "on_track",
    );
  });

  it("judges a finished period on its total", () => {
    const done = { ...base, measured: span };
    expect(assessTarget({ ...done, rule: "reach", target: 100, actual: 100 }).status).toBe("met");
    expect(assessTarget({ ...done, rule: "reach", target: 100, actual: 99 }).status).toBe("missed");
    expect(assessTarget({ ...done, rule: "stay_below", target: 1000, actual: 1001 }).status).toBe(
      "missed",
    );
  });

  it("never calls a run with no end finished, and judges it on the value so far", () => {
    const open = { from: "2026-09-01", to: "2026-11-14", ongoing: true };
    const run = {
      span: open,
      measured: { from: "2026-09-01", to: "2026-11-14" },
      cumulative: true,
    };
    expect(assessTarget({ ...run, rule: "reach", target: 100000, actual: 60000 })).toMatchObject({
      status: "off_track",
      expected: null,
      share: 0.6,
    });
    expect(assessTarget({ ...run, rule: "reach", target: 50000, actual: 60000 }).status).toBe(
      "on_track",
    );
  });

  it("has nothing to judge without a finished day or a value", () => {
    expect(
      assessTarget({ ...base, measured: null, rule: "reach", target: 1, actual: 5 }).status,
    ).toBe("no_data");
    expect(assessTarget({ ...base, rule: "reach", target: 1, actual: null }).status).toBe(
      "no_data",
    );
  });
});

describe("valueForSpan", () => {
  const history = [
    { value: "30000", validFrom: "2026-12-10" },
    { value: "25000", validFrom: "2026-11-01" },
  ];
  const today = "2026-12-20";
  it("takes the value in force on the span's last day", () => {
    expect(valueForSpan(history, { from: "2026-11-01", to: "2026-11-30" }, today)).toBe("25000");
    expect(valueForSpan(history, { from: "2026-12-01", to: "2026-12-31" }, today)).toBe("30000");
    expect(valueForSpan(history, { from: "2026-10-01", to: "2026-10-31" }, today)).toBeNull();
  });

  it("takes today's value for a run with no end, even one set today", () => {
    const set = [{ value: "5000", validFrom: "2026-12-20" }];
    const open = { from: "2026-09-01", to: "2026-12-19", ongoing: true };
    expect(valueForSpan(set, open, today)).toBe("5000");
  });
});
