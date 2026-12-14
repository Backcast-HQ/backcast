// A Klaviyo connection's conversion metric: the account's metrics, listed fresh with one of the
// connection's working logins, for a person to pick the one reports count as a conversion.
import {
  connector as klaviyo,
  defaultConversionMetric,
  listKlaviyoMetrics,
  type KlaviyoMetric,
} from "@backcast/connector-klaviyo";
import { ConnectError, withLogin, type ConnectDeps } from "./connect.ts";
import { providerSetup } from "./connectors.ts";

export type { KlaviyoMetric };

export interface MetricChoices {
  metrics: KlaviyoMetric[];
  /** What reports count when none is chosen: the account's "Placed Order", or null. */
  fallback: KlaviyoMetric | null;
}

/**
 * The account's metrics, through the first of the connection's working logins (a Klaviyo key
 * reaches one account). A ConnectError when no login works; a refused key marks it for sign-in.
 */
export async function metricChoices(
  deps: ConnectDeps,
  loginIds: readonly string[],
): Promise<MetricChoices> {
  const setup = providerSetup("klaviyo");
  const [loginId] = loginIds;
  if (!setup || !loginId) {
    throw new ConnectError(
      "No working key reaches this account, so its metrics can't be listed. Paste a new Klaviyo key first.",
    );
  }
  const metrics = await withLogin(deps, setup, loginId, (ctx) =>
    listKlaviyoMetrics({ ...ctx, credentials: klaviyo.credentialsSchema.parse(ctx.credentials) }),
  );
  return { metrics, fallback: defaultConversionMetric(metrics) };
}
