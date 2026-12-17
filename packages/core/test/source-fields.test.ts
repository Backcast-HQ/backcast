import { describe, expect, it } from "vitest";
import {
  dimensionReads,
  FieldPickFields,
  FieldRule,
  isSourceDimension,
  LookupInput,
  PickedDimensionKey,
  pickedDimensionKey,
  PickedMetricKey,
  pickedMetricKey,
} from "../src/index.ts";

describe("picked field keys (ADR 0044, Decision 8)", () => {
  it("names a dimension by its provider and a metric by its one source", () => {
    expect(pickedDimensionKey("ga4", "custom_event.form_id")).toBe("ga4.custom_event.form_id");
    expect(pickedDimensionKey("google-ads", "segments.ad_network_type")).toBe(
      "google_ads.segments.ad_network_type",
    );
    expect(pickedMetricKey("all_conversions_value", "google-ads")).toBe(
      "field.all_conversions_value@google-ads",
    );
  });

  it("accepts the keys it makes, and never a built-in namespace or a sourceless metric", () => {
    for (const key of [
      "ga4.custom_event.form_id",
      "meta_ads.publisher_platform",
      "shopify.order.tags",
    ]) {
      expect(PickedDimensionKey.safeParse(key).success, key).toBe(true);
    }
    for (const key of ["web.page_title", "order.tags", "GA4.x", "ga4", "ga4.Form"]) {
      expect(PickedDimensionKey.safeParse(key).success, key).toBe(false);
    }
    expect(PickedMetricKey.safeParse("field.custom_event.quote_value@ga4").success).toBe(true);
    for (const key of ["field.x", "field.x@", "spend@meta-ads", "field.X@ga4"]) {
      expect(PickedMetricKey.safeParse(key).success, key).toBe(false);
    }
  });
});

describe("FieldPickFields", () => {
  const dim = (id: string, family = "event") => ({
    id,
    kind: "dimension" as const,
    family,
    label: id,
    key: `ga4.${id.toLowerCase()}`,
  });
  const metric = {
    id: "eventValue",
    kind: "metric" as const,
    family: "event",
    label: "Event value",
    type: "amount" as const,
    aggregation: "sum" as const,
    key: "field.event_value@ga4",
  };

  it("takes one metric, or one to four dimensions of one family", () => {
    expect(FieldPickFields.safeParse([metric]).success).toBe(true);
    expect(FieldPickFields.safeParse([dim("a"), dim("b")]).success).toBe(true);
    expect(FieldPickFields.safeParse([dim("a"), metric]).success).toBe(false);
    expect(FieldPickFields.safeParse(["a", "b", "c", "d", "e"].map((x) => dim(x))).success).toBe(
      false,
    );
    expect(FieldPickFields.safeParse([dim("a"), dim("b", "item")]).success).toBe(false);
    expect(FieldPickFields.safeParse([dim("a"), dim("a")]).success).toBe(false);
    expect(FieldPickFields.safeParse([{ ...metric, aggregation: "ratio" }]).success).toBe(false);
  });

  it("keys a metric as a metric and a dimension as a dimension", () => {
    expect(FieldPickFields.safeParse([{ ...metric, key: "ga4.event_value" }]).success).toBe(false);
    expect(FieldPickFields.safeParse([{ ...dim("a"), key: "field.a@ga4" }]).success).toBe(false);
  });
});

describe("picked dimensions in a team's own fields (ADR 0044, item 45)", () => {
  const form = "ga4.custom_event.form_id";

  it("lets a rule read one, as it reads a built-in column dimension", () => {
    expect(isSourceDimension(form)).toBe(true);
    expect(isSourceDimension("web.page")).toBe(true);
    expect(isSourceDimension("form_kind")).toBe(false);
    const rule = FieldRule.parse({
      when: [{ field: form, op: "is", value: "contact" }],
      then: { value: "Sales" },
    });
    const field = { rules: [rule], fallback: null };
    expect(dimensionReads(new Map([["form_kind", field]]), "form_kind")).toEqual([form]);
  });

  it("lets a lookup name its values on its own source only", () => {
    const lookup = { key: "form_name", label: "Form name", fallback: { kind: "raw" } };
    expect(LookupInput.safeParse({ ...lookup, source: "ga4", dimension: form }).success).toBe(true);
    expect(
      LookupInput.safeParse({ ...lookup, source: "google-ads", dimension: form }).success,
    ).toBe(false);
    expect(
      LookupInput.safeParse({
        ...lookup,
        source: "google-ads",
        dimension: "google_ads.segments.ad_network_type",
      }).success,
    ).toBe(true);
  });
});
