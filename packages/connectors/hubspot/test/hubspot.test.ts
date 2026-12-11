import { PermanentError, TransientError } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { searchAll } from "../src/api.ts";
import { amountOf, isoOf } from "../src/index.ts";

describe("amountOf", () => {
  it("keeps amounts exact, and none as null", () => {
    expect(amountOf("2500.50", "1")).toBe("2500.5");
    expect(amountOf("0012", "1")).toBe("12");
    expect(amountOf("0.1234567", "1")).toBe("0.123457");
    expect(amountOf("0.1234564", "1")).toBe("0.123456");
    expect(amountOf("9.9999995", "1")).toBe("10");
    expect(amountOf("1.5E3", "1")).toBe("1500");
    expect(amountOf("", "1")).toBeNull();
    expect(amountOf(null, "1")).toBeNull();
    // A negative deal amount isn't a sale: left out rather than subtracted.
    expect(amountOf("-5", "1")).toBeNull();
    expect(() => amountOf("lots", "1")).toThrow(PermanentError);
    expect(() => amountOf("1.5E25", "1")).toThrow(PermanentError);
    expect(amountOf("123456789012345", "1")).toBeNull();
    expect(amountOf("99999999999999.9999999", "1")).toBeNull();
    expect(amountOf("99999999999999.99", "1")).toBe("99999999999999.99");
  });
});

describe("isoOf", () => {
  it("reads epoch milliseconds and ISO instants", () => {
    expect(isoOf("1764604800000")).toBe("2025-12-01T16:00:00.000Z");
    expect(isoOf("2026-12-01T14:00:00Z")).toBe("2026-12-01T14:00:00.000Z");
    expect(isoOf("")).toBeNull();
    expect(isoOf("soon")).toBeNull();
  });
});

describe("searchAll", () => {
  const DAY = 86_400_000;
  /** A fake search: `total` per range from `count`, one record per call. */
  const fake = (count: (from: number, to: number) => number) => {
    const ranges: [number, number][] = [];
    const ctx = testContext({
      config: {},
      credentials: {
        accessToken: ["pat", "na1", "00000000-0000-0000-0000-000000000000"].join("-"),
      },
      http: async (req: Request) => {
        const body = (await req.json()) as {
          filterGroups: { filters: { value: string; highValue: string }[] }[];
        };
        const f = body.filterGroups[0]?.filters[0];
        const range: [number, number] = [Number(f?.value), Number(f?.highValue)];
        ranges.push(range);
        const total = count(...range);
        const results = total < 10_000 ? [{ id: String(range[0]), properties: {} }] : [];
        return Response.json({ total, results });
      },
    });
    return { ctx, ranges };
  };

  it("halves a range over the cap until each part fits, covering it exactly once", async () => {
    // Over the cap above a quarter of a day: a bulk edit that busy has to be read in parts.
    const { ctx, ranges } = fake((from, to) => (to - from > DAY / 4 ? 10_000 : 1));
    const records = await searchAll(ctx, "contacts", "createdate", [], 0, 2 * DAY);
    expect(ranges[0]).toEqual([0, 2 * DAY]);
    // The ranges that were read tile [0, 2 days] with no gap or overlap.
    const read = ranges.filter(([f, t]) => t - f <= DAY / 4).sort((a, b) => a[0] - b[0]);
    expect(records).toHaveLength(read.length);
    expect(read[0]?.[0]).toBe(0);
    expect(read.at(-1)?.[1]).toBe(2 * DAY);
    for (let i = 1; i < read.length; i++) expect(read[i]?.[0]).toBe((read[i - 1]?.[1] ?? 0) + 1);
  });

  it("throws rather than read part of a single instant over the cap", async () => {
    const { ctx } = fake(() => 10_000);
    await expect(searchAll(ctx, "contacts", "createdate", [], 0, DAY - 1)).rejects.toThrow(
      /can't be read completely/,
    );
  });

  it("tries again rather than load a search that came back short", async () => {
    const { ctx } = fake(() => 5);
    await expect(searchAll(ctx, "contacts", "createdate", [], 0, DAY)).rejects.toThrow(
      TransientError,
    );
  });
});
