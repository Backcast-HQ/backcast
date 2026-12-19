// The same_orders_overlap warning (ADR 0048): a custom metric that adds Recharge's subscription
// revenue to Shopify's revenue or gross sales counts the same orders' money twice, so it's warned
// of, never refused; a ratio of the two, or either alone, isn't.
import type { MetricNode } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { addedRuns, sameOrdersOf } from "../src/overlap.ts";

const metric = (key: string): MetricNode => ({ kind: "metric", key });
const calc = (
  op: "add" | "subtract" | "multiply" | "divide",
  left: MetricNode,
  right: MetricNode,
) => ({ kind: "calculated", op, left, right }) as MetricNode;
const recharge = metric("subscription_revenue@recharge");

describe("same_orders_overlap", () => {
  it("names both sources when subscription revenue is added to the store's revenue", () => {
    for (const store of ["revenue@shopify", "gross_sales@shopify"]) {
      expect(sameOrdersOf(addedRuns(calc("add", metric(store), recharge))), store).toEqual([
        "recharge",
        "shopify",
      ]);
    }
    // Deep in a sum of three, too.
    const three = calc(
      "add",
      metric("spend@meta-ads"),
      calc("add", recharge, metric("revenue@shopify")),
    );
    expect(sameOrdersOf(addedRuns(three))).toEqual(["recharge", "shopify"]);
  });

  it("says nothing of a share, a difference or a sum without the store's revenue", () => {
    for (const node of [
      calc("divide", recharge, metric("revenue@shopify")),
      calc("subtract", metric("revenue@shopify"), recharge),
      calc("add", recharge, metric("subscription_refunds@recharge")),
      calc("add", metric("revenue@shopify"), metric("shipping@shopify")),
    ]) {
      expect(sameOrdersOf(addedRuns(node))).toEqual([]);
    }
  });
});
