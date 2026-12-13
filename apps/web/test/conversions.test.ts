import type { ConversionActionLine, ConversionSource } from "@backcast/semantic";
import { describe, expect, it } from "vitest";
import {
  actionLabel,
  byCategory,
  categoryLabel,
  doubleCounts,
  metaAction,
  metaActionLabel,
  nextPurchaseActions,
  reconciliation,
  share,
} from "../lib/conversions.ts";

const line = (over: Partial<ConversionActionLine>): ConversionActionLine => ({
  actionId: "a",
  name: "a",
  category: "PURCHASE",
  conversions: "0",
  value: "0",
  addable: true,
  ...over,
});

const google = (headline: string | null, parts: string[]): ConversionSource => {
  const actions = parts.map((n, i) =>
    line({ actionId: `g/${i}`, name: `Action ${i}`, conversions: n }),
  );
  const total = parts.reduce((s, n) => s + Number(n), 0);
  return {
    connectionId: "c",
    provider: "google-ads",
    name: "Ads",
    externalAccountId: "1",
    actions,
    total: { conversions: String(total), value: "0" },
    headline: headline === null ? null : { conversions: headline, value: "0" },
  };
};

describe("categoryLabel", () => {
  it("words Google's enum", () => {
    expect(categoryLabel("ADD_TO_CART")).toBe("Add to cart");
    expect(categoryLabel("PURCHASE")).toBe("Purchase");
    expect(categoryLabel("DEFAULT")).toBe("Other");
    expect(categoryLabel("UNKNOWN")).toBe("Uncategorized");
  });
});

describe("metaAction", () => {
  it("finds the one standard event behind each source's type", () => {
    for (const type of [
      "purchase",
      "omni_purchase",
      "offsite_conversion.fb_pixel_purchase",
      "app_custom_event.fb_mobile_purchase",
      "offline_conversion.purchase",
      "onsite_web_purchase",
      "onsite_web_app_purchase",
    ]) {
      expect(metaAction(type).event, type).toBe("purchase");
    }
    expect(metaAction("offsite_conversion.fb_pixel_initiate_checkout").event).toBe(
      "initiated_checkout",
    );
    expect(metaAction("omni_initiated_checkout").event).toBe("initiated_checkout");
  });

  it("tells a custom conversion apart", () => {
    expect(metaAction("offsite_conversion.custom.123456")).toEqual({
      event: null,
      source: "pixel",
      customId: "123456",
    });
  });

  it("words types for people", () => {
    expect(metaActionLabel("omni_purchase")).toBe("Purchase (all sources)");
    expect(metaActionLabel("offsite_conversion.fb_pixel_add_to_cart")).toBe("Add to cart (pixel)");
    expect(metaActionLabel("offsite_conversion.custom.99")).toBe("Custom conversion 99");
    expect(metaActionLabel("link_click")).toBe("Link click");
  });

  it("keeps a Google action's own name", () => {
    const source = google("1", ["1"]);
    expect(actionLabel(source, line({ actionId: "g/1", name: "Website purchase" }))).toBe(
      "Website purchase",
    );
    expect(
      actionLabel(
        { provider: "meta-ads" },
        line({ actionId: "omni_purchase", name: "omni_purchase" }),
      ),
    ).toBe("Purchase (all sources)");
  });
});

describe("share and byCategory", () => {
  it("shares only lines that add up", () => {
    const source = google("4", ["1", "3"]);
    expect(share(line({ conversions: "1" }), source)).toBe(0.25);
    expect(share(line({ conversions: "1", addable: false }), source)).toBeNull();
    expect(share(line({}), google("0", ["0"]))).toBeNull();
  });

  it("sums addable lines per category, biggest first", () => {
    const source = {
      ...google(null, []),
      actions: [
        line({ category: "PURCHASE", conversions: "2", value: "20" }),
        line({ category: "PURCHASE", conversions: "1", value: "10" }),
        line({ category: "ADD_TO_CART", conversions: "9", value: "0" }),
        line({ category: "DEFAULT", conversions: "50", addable: false }),
      ],
    };
    expect(byCategory(source)).toEqual([
      { category: "ADD_TO_CART", conversions: 9, value: 0 },
      { category: "PURCHASE", conversions: 3, value: 30 },
    ]);
  });
});

describe("reconciliation", () => {
  const window = "Nov 1 – 30";

  it("says nothing without a platform total", () => {
    expect(reconciliation(google(null, ["3"]), window, "en-US")).toBeNull();
  });

  it("says the parts account for all when they agree at the printed precision", () => {
    expect(reconciliation(google("10.02", ["10"]), window, "en-US")).toEqual({
      text: "Accounts for all 10 Google Ads conversions in Nov 1 – 30.",
      flagged: false,
    });
  });

  it("compares at the printed precision, one decimal", () => {
    // Print as 10 and 10.1: not the same.
    expect(reconciliation(google("10.04", ["10.08"]), window, "en-US")?.text).not.toContain(
      "Accounts for all",
    );
    // Both print as 10.1: the same.
    expect(reconciliation(google("10.06", ["10.11"]), window, "en-US")?.text).toBe(
      "Accounts for all 10.1 Google Ads conversions in Nov 1 – 30.",
    );
  });

  it("explains parts above the total as secondary actions", () => {
    const r = reconciliation(google("100", ["100", "250"]), window, "en-US");
    expect(r?.flagged).toBe(false);
    expect(r?.text).toContain("adds up to 350: the other 250 are secondary actions");
  });

  it("states a small shortfall without flagging it, and flags a big one", () => {
    const small = reconciliation(google("1000", ["996"]), window, "en-US");
    expect(small?.flagged).toBe(false);
    expect(small?.text).toContain("account for 996. A gap that size is the usual");
    const big = reconciliation(google("1000", ["900"]), window, "en-US");
    expect(big).toEqual({
      text: "Google Ads reports 1,000 conversions in Nov 1 – 30, from the actions it counts as primary. These actions account for only 900: 100 are unaccounted for.",
      flagged: true,
    });
  });
});

describe("nextPurchaseActions", () => {
  const saved = [
    { connectionId: "c1", actionId: "old" },
    { connectionId: "c1", actionId: "omni_purchase" },
  ];

  it("takes what's ticked, and keeps saved actions the page didn't show", () => {
    expect(
      nextPurchaseActions(
        ["c2:customers/1/conversionActions/1"],
        ["c1:omni_purchase", "c2:customers/1/conversionActions/1"],
        saved,
      ),
    ).toEqual([
      { connectionId: "c1", actionId: "old" },
      { connectionId: "c2", actionId: "customers/1/conversionActions/1" },
    ]);
  });

  it("splits at the first colon, so an action id may hold one", () => {
    expect(nextPurchaseActions(["c1:a:b"], ["c1:a:b"], [])).toEqual([
      { connectionId: "c1", actionId: "a:b" },
    ]);
  });

  it("refuses a value the page couldn't have sent", () => {
    expect(nextPurchaseActions(["nocolon"], [], [])).toBeNull();
    expect(nextPurchaseActions([":a"], [], [])).toBeNull();
    expect(nextPurchaseActions(["c1:"], [], [])).toBeNull();
  });
});

describe("doubleCounts", () => {
  const meta = (types: string[]): ConversionSource => ({
    connectionId: "m",
    provider: "meta-ads",
    name: "Meta",
    externalAccountId: "act_1",
    actions: types.map((t) =>
      line({ actionId: t, name: t, addable: t.startsWith("omni_"), category: "DEFAULT" }),
    ),
    total: { conversions: "0", value: "0" },
    headline: null,
  });
  const pick = (connectionId: string, ids: string[]) =>
    ids.map((actionId) => ({ connectionId, actionId }));

  it("flags two of Meta's views of one event as certain", () => {
    const source = meta([
      "omni_purchase",
      "offsite_conversion.fb_pixel_purchase",
      "omni_add_to_cart",
    ]);
    const found = doubleCounts(
      [source],
      pick("m", ["omni_purchase", "offsite_conversion.fb_pixel_purchase", "omni_add_to_cart"]),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.certain).toBe(true);
    expect(found[0]?.text).toContain(
      "Purchase (all sources) and Purchase (pixel) are the same purchase conversions",
    );
  });

  it("flags a custom conversion beside another chosen type as possible", () => {
    const source = meta(["omni_purchase", "offsite_conversion.custom.77"]);
    const found = doubleCounts(
      [source],
      pick("m", ["omni_purchase", "offsite_conversion.custom.77"]),
    );
    expect(found).toEqual([
      expect.objectContaining({
        certain: false,
        text: expect.stringContaining("Custom conversion 77 is a slice"),
      }),
    ]);
    // On its own, a custom conversion counts nothing twice.
    expect(doubleCounts([source], pick("m", ["offsite_conversion.custom.77"]))).toEqual([]);
  });

  it("flags two Google Purchase actions as possible, and nothing for one", () => {
    const google = {
      ...meta([]),
      provider: "google-ads" as const,
      connectionId: "g",
      actions: [
        line({ actionId: "g/1", name: "Website purchase" }),
        line({ actionId: "g/2", name: "Purchase (Google Analytics)" }),
        line({ actionId: "g/3", name: "Add to cart", category: "ADD_TO_CART" }),
      ],
    };
    expect(doubleCounts([google], pick("g", ["g/1", "g/3"]))).toEqual([]);
    const found = doubleCounts([google], pick("g", ["g/1", "g/2"]));
    expect(found).toEqual([
      expect.objectContaining({
        certain: false,
        text: expect.stringContaining(
          "Website purchase and Purchase (Google Analytics) are all Purchase actions",
        ),
      }),
    ]);
  });

  it("keeps accounts apart", () => {
    const a = meta(["omni_purchase"]);
    const b = { ...meta(["offsite_conversion.fb_pixel_purchase"]), connectionId: "m2" };
    expect(
      doubleCounts(
        [a, b],
        [...pick("m", ["omni_purchase"]), ...pick("m2", ["offsite_conversion.fb_pixel_purchase"])],
      ),
    ).toEqual([]);
  });
});
