// The custom domain a request is on, if it's on one (ADR 0063): a host outside this install's own
// that a host's plugin says is one workspace's. Whoever that workspace belongs to controls the
// domain's DNS, so nothing there is trusted beyond that one workspace.
//
// No server-only import: proxy.ts reads this too. The matcher (@backcast/db) is kept on globalThis,
// since Next loads the proxy and the pages as separate copies of a module; instrumentation.ts sets
// it at startup when a plugin has the hook. Without one there are no custom domains, and nothing is
// asked.
import type { CustomHost, CustomHosts } from "@backcast/db";

export type { CustomHost, CustomHosts };

const KEY = Symbol.for("backcast.custom-hosts");
const shared = globalThis as { [KEY]?: CustomHosts | undefined };

/** The matcher, or undefined when no plugin serves custom domains. */
export function customHosts(): CustomHosts | undefined {
  return shared[KEY];
}

export function setCustomHosts(hosts: CustomHosts | undefined): void {
  shared[KEY] = hosts;
}

/** The custom domain `host` names, or null. Rejects when that can't be told. */
export async function matchCustomHost(host: string | null): Promise<CustomHost | null> {
  return (await shared[KEY]?.match(host)) ?? null;
}
