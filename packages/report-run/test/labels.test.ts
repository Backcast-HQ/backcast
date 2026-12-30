import { describe, expect, it } from "vitest";
import { inSentence } from "../src/labels.ts";

describe("a label inside a sentence", () => {
  it.each([
    ["Revenue", "revenue"],
    ["Return on ad spend", "return on ad spend"],
    ["Authority Score", "authority score"],
    ["Ad conversion ROAS", "ad conversion ROAS"],
    ["SMS click rate", "SMS click rate"],
    ["Sessions by GA4 channel", "sessions by GA4 channel"],
    ["Cost per ThruPlay", "cost per ThruPlay"],
    ["Search lost IS (budget)", "search lost IS (budget)"],
    ["Cart revenue (Google Ads)", "cart revenue (Google Ads)"],
    ["A chart", "a chart"],
  ])("%s", (label, words) => {
    expect(inSentence(label)).toBe(words);
  });
});
