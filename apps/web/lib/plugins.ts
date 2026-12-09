// The host services the installed plugins set (packages/plugin-api). The core ships no plugins, so
// on a self-hosted install every service is unset and the core's defaults apply. This is the one
// place the web app reads `@backcast/plugins`.
import { resolveHostServices, type HostServices } from "@backcast/plugin-api";
import { plugins } from "@backcast/plugins";

let services: HostServices | undefined;

/** The host services, resolved once. Throws PluginConflictError if two plugins set one service. */
export function hostServices(): HostServices {
  services ??= resolveHostServices(plugins);
  return services;
}
