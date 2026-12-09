// Connectors the worker runs, by provider id. Google Sheets has no warehouse mapping yet: its rows
// land in raw on every sync, kept for replay, and reach reports once custom data has a wh table.
// CSV waits for a way to connect it from the app.
import type { ConnectorDefinition } from "@backcast/connectors-sdk";
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as klaviyo } from "@backcast/connector-klaviyo";
import { connector as metaAds } from "@backcast/connector-meta-ads";
import { connector as sheets } from "@backcast/connector-sheets";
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

/** Providers whose rows stay in raw for now: every sync lands them, nothing maps them to wh. */
export const RAW_ONLY: ReadonlySet<string> = new Set(["sheets"]);

export const connectors: ReadonlyMap<string, ConnectorDefinition<unknown, unknown>> = new Map(
  [
    register(shopify),
    register(googleAds),
    register(metaAds),
    register(ga4),
    register(gsc),
    register(klaviyo),
    register(sheets),
  ].map((c) => [c.id, c]),
);
