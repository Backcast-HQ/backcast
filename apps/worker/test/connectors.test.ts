// The registry runs every connector whose streams the warehouse can load, and the raw-only ones.
import { createHmac } from "node:crypto";
import { PICKED_FIELDS_STREAM, PICKS_CONFIG_KEY as CORE_PICKS_KEY } from "@backcast/core";
import { PICKED_STREAM, PICKS_CONFIG_KEY } from "@backcast/connectors-sdk";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { orderRowOf } from "@backcast/connector-shopify";
import { connectors } from "../src/connectors.ts";

describe("the connector registry", () => {
  it("keeps picks under the config key the connectors read (ADR 0044)", () => {
    expect(CORE_PICKS_KEY).toBe(PICKS_CONFIG_KEY);
    expect(PICKED_FIELDS_STREAM).toBe(PICKED_STREAM);
  });

  it("lists each mapped provider under its own id", () => {
    expect([...connectors.keys()].sort()).toEqual(
      [
        "adroll",
        "amazon-ads",
        "attentive",
        "callrail",
        "choozle",
        "criteo",
        "csv",
        "facebook-pages",
        "ga4",
        "google-ads",
        "gsc",
        "http",
        "hubspot",
        "impact",
        "instagram",
        "judge-me",
        "klaviyo",
        "linkedin-ads",
        "linkedin-pages",
        "mailchimp",
        "merchant-center",
        "meta-ads",
        "microsoft-ads",
        "mntn",
        "okendo",
        "omnisend",
        "pinterest",
        "pinterest-ads",
        "recharge",
        "reddit-ads",
        "semrush",
        "sheets",
        "shopify",
        "skio",
        "snapchat-ads",
        "tiktok",
        "tiktok-ads",
        "yotpo",
        "youtube",
      ].sort(),
    );
    for (const [id, connector] of connectors) expect(connector.id).toBe(id);
  });

  it("has a warehouse mapping for every stream it syncs", () => {
    for (const [provider, connector] of connectors) {
      for (const stream of connector.streams) {
        const mapped =
          mappings.windowLoaderFor(provider, stream.name) ??
          mappings.groupLoaderFor(provider, stream.name);
        expect(mapped, `${provider}/${stream.name}`).toBeDefined();
      }
    }
  });

  it("reads every stream the warehouse maps for a registered provider", () => {
    const missing = mappings.allMappings
      .filter((m) => connectors.has(m.provider))
      .map((m) => `${m.provider}/${m.stream}`)
      .filter((name) => {
        const [provider, stream] = name.split("/") as [string, string];
        return !connectors.get(provider)?.streams.some((s) => s.name === stream);
      });
    expect(missing).toEqual([]);
  });

  it("lands Shopify order rows the warehouse's orders mapping accepts", () => {
    const row = orderRowOf(
      {
        id: "gid://shopify/Order/1",
        test: false,
        processedAt: "2026-11-02T01:30:00Z",
        cancelledAt: null,
        sourceName: "web",
        currencyCode: "USD",
        customer: { id: "gid://shopify/Customer/1" },
      },
      "America/Denver",
      (id) => createHmac("sha256", "test").update(id).digest("hex"),
    );
    // The pseudonym the connector lands is one the warehouse takes.
    expect(mappings.orderRow.parse(row)).toMatchObject({
      orderId: "gid://shopify/Order/1",
      customerKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });
});
