// How the web app knows that a plugin's change must be refused (ADR 0059): the request it asks from
// runs in an operate-as session, or the host made the workspace read only. No server-only import:
// instrumentation.ts builds the services at startup, outside any request.
import type { PluginChangeDeps } from "@backcast/db";
import { askWorkspaceAccess } from "./host-access.ts";
import { operateAsServices } from "./operate-as-service.ts";

export function pluginChangeDeps(pluginName: string): Required<PluginChangeDeps> {
  const sessions = operateAsServices(pluginName);
  return {
    // Outside a request there's no session.
    operating: async () => (await sessions.current()) !== null,
    readOnly: async (workspace) => (await askWorkspaceAccess(workspace)).mode === "read_only",
  };
}
