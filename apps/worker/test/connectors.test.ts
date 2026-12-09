// The registry runs every connector whose streams the warehouse can load, and the raw-only ones.
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { orderRowOf } from "@backcast/connector-shopify";
import { connectors, RAW_ONLY } from "../src/connectors.ts";

describe("the connector registry", () => {
  it("lists each mapped provider under its own id", () => {
    expect([...connectors.keys()].sort()).toEqual(
      ["ga4", "google-ads", "gsc", "klaviyo", "meta-ads", "sheets", "shopify"].sort(),
    );
    for (const [id, connector] of connectors) expect(connector.id).toBe(id);
  });

  it("has a warehouse mapping for every stream it syncs, except the raw-only providers'", () => {
    for (const [provider, connector] of connectors) {
      for (const stream of connector.streams) {
        const mapped =
          mappings.windowLoaderFor(provider, stream.name) ??
          mappings.groupLoaderFor(provider, stream.name);
        // A raw-only provider that gains a mapping should leave RAW_ONLY, so its data is called
        // ready for reports.
        if (RAW_ONLY.has(provider)) expect(mapped, `${provider}/${stream.name}`).toBeUndefined();
        else expect(mapped, `${provider}/${stream.name}`).toBeDefined();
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
      },
      "America/Denver",
    );
    expect(mappings.orderRow.parse(row)).toMatchObject({ orderId: "gid://shopify/Order/1" });
  });
});
