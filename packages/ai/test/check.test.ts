import { describe, expect, it } from "vitest";
import { checkNumbers, findNumbers } from "../src/check.ts";
import { compute } from "../src/compute.ts";

// A query_metrics answer as the semantic layer gives it: exact decimal strings.
const query = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      values: {
        spend: "12345.67",
        revenue: "45678.9",
        roas: "3.70",
        ctr: "0.0213",
        orders: "1234",
      },
    },
  ],
  meta: { complete_through: "2026-12-08" },
};
const efforts = {
  efforts: [
    { id: "9c0e6d1a-1111-4a3b-8c2d-000000000001", name: "Spring Sale 2026 - 40% off" },
    { id: "9c0e6d1a-1111-4a3b-8c2d-000000000002", name: "Campaign 77", external_id: "120208" },
  ],
};
const metricWords = new Set(["orders", "clicks", "sessions", "leads"]);
const check = (text: string, extra: Partial<Parameters<typeof checkNumbers>[0]> = {}) =>
  checkNumbers({ text, typed: [], results: [query, efforts], computes: [], metricWords, ...extra });
const flagged = (text: string, extra = {}) => check(text, extra).flagged.map((f) => f.text);

describe("compute", () => {
  it("does exact decimal arithmetic", () => {
    expect(compute({ op: "sum", values: ["0.1", "0.2"] })).toEqual({ ok: true, result: "0.3" });
    expect(compute({ op: "change", values: ["100", "112.5"] })).toEqual({
      ok: true,
      result: "12.5",
    });
    expect(compute({ op: "difference", values: ["100", "112.5"] })).toEqual({
      ok: true,
      result: "-12.5",
    });
    expect(compute({ op: "percent_change", values: ["80", "100"] })).toEqual({
      ok: true,
      result: "25",
    });
    expect(compute({ op: "ratio", values: ["1", "3"] })).toEqual({
      ok: true,
      result: "0.3333333333",
    });
    expect(compute({ op: "share", values: ["1", "4"] })).toEqual({ ok: true, result: "25" });
  });

  it("refuses what it can't do, without throwing", () => {
    expect(compute({ op: "ratio", values: ["1", "0"] }).ok).toBe(false);
    expect(compute({ op: "percent_change", values: ["0", "5"] }).ok).toBe(false);
    expect(compute({ op: "change", values: ["1"] }).ok).toBe(false);
  });
});

describe("findNumbers", () => {
  it("reads money, grouping, percents and suffixes", () => {
    const found = findNumbers(
      "Spend was $12,345.67, ROAS 3.7x, CTR 2.1%, revenue €45.7k and 1.2M views.",
    );
    expect(found.map((n) => [n.text, n.digits, n.scale, n.percent, n.money])).toEqual([
      ["$12,345.67", "12345.67", 1, false, true],
      ["3.7x", "3.7", 1, false, false],
      ["2.1%", "2.1", 1, true, false],
      ["€45.7k", "45.7", 1000, false, true],
      ["1.2M", "1.2", 1e6, false, false],
    ]);
  });

  it("leaves out dates, times, periods, ordinals, list markers, ids and words with digits", () => {
    const text = [
      "1. From 2026-11-01 to Nov 30, 2026 (the last 30 days, a 7-day window), Q3 and H1,",
      "at 9:30 am, the 1st and 22nd, week 3, id 9c0e6d1a-1111-4a3b-8c2d-000000000001, 11/30,",
      "from 1 to 19 March, 3-9 Mar and March 1 to 19.",
    ].join("\n");
    expect(findNumbers(text)).toEqual([]);
  });

  it("leaves out a quoted name a tool returned, and only that", () => {
    const names = new Set(["spring sale 2026 - 40% off"]);
    const text = `"Spring Sale 2026 - 40% off" spent $100 and "Other 5" spent $200.`;
    expect(findNumbers(text, names).map((n) => n.text)).toEqual(["$100", "5", "$200"]);
  });
});

describe("checkNumbers", () => {
  it("passes numbers read from results, rounded or truncated at the precision written", () => {
    const text =
      "Spend was $12,345.67 ($12.3k, or about $12,346), revenue $45,678.90 ($45.7k), ROAS 3.7, 1,234 orders, CTR 2.13% (0.0213).";
    expect(check(text)).toEqual({ checked: 9, flagged: [] });
  });

  it("flags numbers that trace to nothing, and says where they are", () => {
    const text = "Spend was $12,345.67 and revenue was $50,000.";
    expect(check(text)).toEqual({
      checked: 2,
      flagged: [
        { text: "$50,000", start: text.indexOf("$50,000"), end: text.indexOf("$50,000") + 7 },
      ],
    });
  });

  it("flags a derived number the model worked out itself", () => {
    // 45678.9 / 12345.67 = 3.69998..., which isn't the 3.70 the result says; 270% is made up.
    expect(flagged("Revenue was 270% more than spend.")).toEqual(["270%"]);
  });

  it("passes a compute result whose inputs trace, and flags one whose inputs don't", () => {
    const traced = {
      input: { op: "percent_change" as const, values: ["12345.67", "45678.9"] },
      result: "269.9997",
    };
    expect(flagged("Revenue was 270.0% more than spend.", { computes: [traced] })).toEqual([]);
    const made = { input: { op: "change" as const, values: ["100", "150"] }, result: "50" };
    expect(flagged("Spend rose by 50.", { computes: [made] })).toEqual(["50"]);
  });

  it("chains compute results: a result built on a traced one traces", () => {
    const a = {
      input: { op: "sum" as const, values: ["12345.67", "45678.9"] },
      result: "58024.57",
    };
    const b = {
      input: { op: "share" as const, values: ["12345.67", "58024.57"] },
      result: "21.2765",
    };
    expect(flagged("Spend was 21.3% of the two.", { computes: [b, a] })).toEqual([]);
  });

  it("leaves out numbers the person typed, years, list counts and ids", () => {
    const text =
      "Against your $5,000 goal in 2026, the top 3 campaigns and 2 efforts ran; effort 120208 led.";
    expect(check(text, { typed: ["How did we do against a $5,000 goal?"] })).toEqual({
      checked: 0,
      flagged: [],
    });
  });

  it("checks a count before a metric's name, and counts over ten", () => {
    // (3 would trace: ROAS 3.70 truncates to it.)
    expect(flagged("We had 5 orders and 12 campaigns.")).toEqual(["5", "12"]);
  });

  it("treats a percent as either a percent value or a ratio", () => {
    // ctr is returned as a ratio here; 2.1% and 2.13% are it written as a percent.
    expect(flagged("CTR was 2.1%, then 2.13%, not 9%.")).toEqual(["9%"]);
  });

  it("compares sizes, not signs: a fall is written without its minus", () => {
    const fall = {
      input: { op: "percent_change" as const, values: ["45678.9", "12345.67"] },
      result: "-72.97",
    };
    expect(flagged("Down 73% on the month.", { computes: [fall] })).toEqual([]);
    // A bullet or a dash before a number isn't a minus.
    expect(flagged("- 1,234 orders\n- Meta Ads - 3.70 ROAS")).toEqual([]);
    // Nor is the hyphen in a range: 2.13% traces as itself, and "$-5" is still a minus.
    expect(flagged("CTR 2%-2.13%")).toEqual([]);
    expect(flagged("Spend changed by $-12,345.67.")).toEqual(["$-12,345.67"]);
    // Written with a minus, it needs a negative value.
    expect(flagged("Spend changed by -$12,345.67.")).toEqual(["-$12,345.67"]);
    expect(flagged("A change of -73%.", { computes: [fall] })).toEqual([]);
  });

  it("doesn't trace a compute input by rounding: inputs must be values as given", () => {
    // 4 and 3 round and truncate from ROAS 3.70, but neither is a value.
    const made = { input: { op: "ratio" as const, values: ["4", "3"] }, result: "1.3333333333" };
    expect(flagged("That's $1.33 per order.", { computes: [made] })).toEqual(["$1.33"]);
  });

  it("reads other ways of writing scale and percent", () => {
    // 45678.9 is $45.7k, $0.05m, and 0.0457 million; ctr 0.0213 is 2.13 percent.
    expect(
      flagged("Revenue $0.05m, $0.05MM, 0.0457 million, ROAS 3.7X, CTR 2.13 percent, 2.1pp."),
    ).toEqual([]);
    expect(flagged("Revenue was $1.5m, or 9.9 billion.")).toEqual(["$1.5m", "9.9 billion"]);
  });

  it("checks numbers near words that only look like dates, years or plurals", () => {
    expect(flagged("In March 87 orders came in, this month 45 orders.")).toEqual(["87", "45"]);
    expect(flagged("Meta drove 2050 orders in 2026.")).toEqual(["2050"]);
    expect(flagged("Orders rose to 2050 orders; a total of 1950 orders.")).toEqual([
      "2050",
      "1950",
    ]);
    expect(check("2026 sales were strong; in 2026 orders rose.").checked).toBe(0);
    expect(flagged("Orders were 7 this week; ROAS was 9 versus 3.70.")).toEqual(["7", "9"]);
    expect(flagged("All 8 orders came from Meta.")).toEqual(["8"]);
    // Still not checked: the #1 campaign, days and periods before a plural, 3 ads.
    expect(check("The #1 campaign peaked on March 5.").checked).toBe(0);
    expect(check("On March 31 sales were up. Mar 1–19 orders were steady.").checked).toBe(0);
    expect(check("Weeks 2 and 3 were slow; 3 ads ran.").checked).toBe(0);
  });

  it("leaves out a typed number only as typed: scale and percent count", () => {
    const typed = ["Is ROAS above 9?"];
    expect(flagged("ROAS was 9, not $9M or 9%.", { typed })).toEqual(["$9M", "9%"]);
  });
});
