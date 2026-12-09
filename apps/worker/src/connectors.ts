// Connectors the worker runs, by provider id. A provider is listed once the warehouse has a mapping
// for its streams, so a sync lands rows that reports read. Sheets and CSV land raw data only, and
// wait on a warehouse table for custom data before they're listed here.
import type { ConnectorDefinition } from "@backcast/connectors-sdk";
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as klaviyo } from "@backcast/connector-klaviyo";
import { connector as metaAds } from "@backcast/connector-meta-ads";
import { connector as shopify } from "@backcast/connector-shopify";

/**
 * Widens one connector for the registry. Each argument is still checked against the SDK's type, so
 * a connector export that changes shape fails typecheck here, not at sync time.
 */
function register<Config, Credentials>(
  connector: ConnectorDefinition<Config, Credentials>,
): ConnectorDefinition<unknown, unknown> {
  // Sound for the runner: it parses config and credentials with the connector's own schemas
  // before every call, so each connector only ever sees its own types.
  return connector as unknown as ConnectorDefinition<unknown, unknown>;
}

export const connectors: ReadonlyMap<string, ConnectorDefinition<unknown, unknown>> = new Map(
  [
    register(shopify),
    register(googleAds),
    register(metaAds),
    register(ga4),
    register(gsc),
    register(klaviyo),
  ].map((c) => [c.id, c]),
);
