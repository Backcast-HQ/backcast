import "server-only";
import { workspaceExists } from "@backcast/db";
import { DEMO_WORKSPACE } from "@backcast/demo/workspace";
import { getDb } from "./db.ts";

/** Whether BACKCAST_DEMO is on, as the worker reads it. */
export function demoEnabled(value = process.env.BACKCAST_DEMO): boolean {
  return value === "on";
}

/**
 * Whether people may open the demo workspace: the demo is on and the worker has created it. Its
 * data is invented, so with the demo on any signed-in person may join it to look around.
 */
export async function demoAvailable(): Promise<boolean> {
  return demoEnabled() && workspaceExists(getDb().tenant, DEMO_WORKSPACE.id);
}

export { DEMO_WORKSPACE };
