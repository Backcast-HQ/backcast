// The custom domain matcher from the installed plugins' hooks (ADR 0063), made once at startup.
import { customHostMatcher, type CustomHosts } from "@backcast/db";
import { askWithin, CUSTOM_HOST_TIMEOUT_MS, type HostServices } from "@backcast/plugin-api";
import { getDb } from "./db.ts";

/** Undefined with no customHost: then no host is a custom domain, and customOrigin isn't asked. */
export function customHostsFrom({
  customHost,
  customOrigin,
}: Pick<HostServices, "customHost" | "customOrigin">): CustomHosts | undefined {
  if (!customHost) return undefined;
  return customHostMatcher({
    ask: (host) => askWithin("customHost", CUSTOM_HOST_TIMEOUT_MS, () => customHost(host)),
    askOrigin:
      customOrigin &&
      ((workspace) =>
        askWithin("customOrigin", CUSTOM_HOST_TIMEOUT_MS, () => customOrigin(workspace))),
    tenant: () => getDb().tenant,
    // The error's class only: a host's own message may name what a log shouldn't.
    onError: (error) =>
      console.error(
        "The host's custom domains service failed:",
        error instanceof Error ? error.name : "unknown",
      ),
  });
}
