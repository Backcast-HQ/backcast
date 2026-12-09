"use server";

import { listClientConnections, queueSync, setConnectionSwitches } from "@backcast/db";
import { createLogger } from "@backcast/core";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { canManageConnections, syncBlocked } from "../../../../../../../lib/connections.ts";
import { WORKER_PROVIDERS } from "../../../../../../../lib/connectors.ts";
import { getJobQueue } from "../../../../../../../lib/jobs.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

const switchForm = z.object({
  slug: z.string().min(1),
  clientId: z.uuid(),
  connectionId: z.uuid(),
  field: z.enum(["enabled", "inReports"]),
  value: z.enum(["on", "off"]),
});

/**
 * Turns a connection's loading or reporting on or off. A server action can be called directly, so
 * the role is checked here on every call, not only by hiding the switch. (The membership row isn't
 * locked: a demotion committed while this runs takes effect from the next request.)
 */
export async function setSwitch(form: FormData): Promise<void> {
  const parsed = switchForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) notFound();
  const { slug, clientId, connectionId, field, value } = parsed.data;
  const ctx = await requireWorkspace(slug);
  const outcome = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return "forbidden" as const;
    const found = await setConnectionSwitches(tx, clientId, connectionId, {
      [field]: value === "on",
    });
    return found ? ("ok" as const) : ("missing" as const);
  });
  if (outcome === "forbidden") throw new Error("Only owners and admins can change connections");
  if (outcome === "missing") notFound();
  revalidatePath(`/w/${slug}/c/${clientId}/connections`);
}

export interface SyncNowState {
  message?: string;
}

const log = createLogger({ fields: { service: "web", task: "sync-now" } });

const syncForm = z.object({ slug: z.string().min(1), clientId: z.uuid(), connectionId: z.uuid() });

/**
 * Queues a connection's sync now, the same job the dispatcher queues, so it never runs twice at
 * once. Owners and admins only, checked here. Only where the worker would sync it: a platform it
 * runs, loading data, with a working login that isn't backing off.
 */
export async function syncNow(_prev: SyncNowState, form: FormData): Promise<SyncNowState> {
  const parsed = syncForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: "That connection wasn't found." };
  const { slug, clientId, connectionId } = parsed.data;
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return "forbidden" as const;
    return (await listClientConnections(tx, clientId)).find((c) => c.id === connectionId) ?? null;
  });
  if (found === "forbidden") return { message: "Only owners and admins can start a sync." };
  if (!found) return { message: "That connection wasn't found." };
  const why = syncBlocked(found, WORKER_PROVIDERS);
  if (why) return { message: why };
  try {
    const id = await queueSync(await getJobQueue(), {
      workspaceId: ctx.workspace.id,
      connectionId,
    });
    return {
      message: id ? "Sync queued. It starts when a worker is free." : "A sync is already queued.",
    };
  } catch (error) {
    log.warn("sync now: couldn't queue", { connectionId, error });
    return { message: "Couldn't queue a sync. Try again shortly." };
  }
}
