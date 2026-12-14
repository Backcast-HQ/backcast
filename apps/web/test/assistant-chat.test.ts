// What the assistant's chat panel shows (ADR 0024): flagged numbers in place, the check's line, a
// saved message as the panel reads it, and which requests may ask.
import { describe, expect, it, vi } from "vitest";
import {
  checkSummary,
  flagRuns,
  fromThisSite,
  readCheck,
  toolWords,
} from "../lib/assistant/chat.ts";
import { chatMessage } from "../lib/assistant/panel.ts";

vi.mock("server-only", () => ({}));

describe("flagRuns", () => {
  it("cuts an answer into plain text and flagged numbers, in order", () => {
    const text = "Spend was $250, ROAS 9.1.";
    expect(
      flagRuns(text, [
        { start: 21, end: 24 },
        { start: 10, end: 14 },
      ]),
    ).toEqual([
      { text: "Spend was ", flagged: false },
      { text: "$250", flagged: true },
      { text: ", ROAS ", flagged: false },
      { text: "9.1", flagged: true },
      { text: ".", flagged: false },
    ]);
  });

  it("leaves a span that overlaps or runs past the text plain", () => {
    const runs = flagRuns("12 and 34", [
      { start: 0, end: 2 },
      { start: 1, end: 3 },
      { start: 7, end: 99 },
    ]);
    expect(runs.map((r) => r.text).join("")).toBe("12 and 34");
    expect(runs.filter((r) => r.flagged).map((r) => r.text)).toEqual(["12"]);
  });
});

describe("checkSummary", () => {
  it("says how many numbers couldn't be checked, or that they all match", () => {
    expect(
      checkSummary({ checked: 3, flagged: [{ text: "$250", start: 0, end: 4 }], stale: false }),
    ).toBe("1 number couldn't be checked against the data. Check it before you pass it on.");
    expect(checkSummary({ checked: 2, flagged: [], stale: false })).toBe(
      "All 2 numbers match the data.",
    );
    expect(checkSummary({ checked: 0, flagged: [], stale: true })).toBe(
      "The data changed while it answered, so this may be out of date.",
    );
    expect(checkSummary({ checked: 0, flagged: [], stale: false })).toBeNull();
    expect(checkSummary(null)).toBeNull();
  });
});

describe("a saved message", () => {
  const saved = {
    id: "m1",
    role: "assistant" as const,
    content: "Spend was $250.",
    toolCalls: [{ tool: "query_metrics", input: { metrics: ["spend"] } }],
    checked: {
      outcome: "answered",
      prompt: "2026-12-1",
      checked: 1,
      flagged: [{ text: "$250", start: 10, end: 14 }],
      stale: false,
    },
    model: "a-model",
    createdAt: new Date(),
  };

  it("is an AI answer with its model and check when it answered", () => {
    expect(chatMessage(saved)).toEqual({
      id: "m1",
      role: "assistant",
      text: "Spend was $250.",
      byModel: true,
      model: "a-model",
      toolCalls: [{ tool: "query_metrics", input: { metrics: ["spend"] } }],
      check: { checked: 1, flagged: [{ text: "$250", start: 10, end: 14 }], stale: false },
    });
  });

  it("is Backcast's own words when the turn stopped or failed", () => {
    const stopped = chatMessage({ ...saved, checked: { outcome: "stopped" }, model: null });
    expect(stopped).toMatchObject({ byModel: false, model: null, check: null });
  });

  it("reads a check of another shape as none", () => {
    expect(readCheck({ checked: "3" })).toBeNull();
    expect(readCheck({ checked: 1, flagged: [{ text: 1 }, null] })).toEqual({
      checked: 1,
      flagged: [],
      stale: false,
    });
  });
});

describe("asking", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("takes a JSON request from the app's own pages", () => {
    expect(fromThisSite(headers({ "content-type": "application/json" }))).toBe(true);
    expect(
      fromThisSite(
        headers({ "content-type": "application/json", "sec-fetch-site": "same-origin" }),
      ),
    ).toBe(true);
  });

  it("refuses a form post, or a request a browser says came from another site", () => {
    expect(fromThisSite(headers({ "content-type": "text/plain" }))).toBe(false);
    expect(fromThisSite(headers({}))).toBe(false);
    expect(
      fromThisSite(headers({ "content-type": "application/json", "sec-fetch-site": "cross-site" })),
    ).toBe(false);
    expect(
      fromThisSite(headers({ "content-type": "application/json", "sec-fetch-site": "same-site" })),
    ).toBe(false);
  });

  it("names each tool in words", () => {
    expect(toolWords("query_metrics")).toBe("Querying metrics");
    expect(toolWords("something_new")).toBe("Reading data");
  });
});
