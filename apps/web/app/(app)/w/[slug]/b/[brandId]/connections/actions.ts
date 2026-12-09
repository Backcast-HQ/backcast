"use server";

import {
  listBrandConnections,
  queueSync,
  removeConnection,
  sendConnectionPurge,
  setConnectionSwitches,
} from "@backcast/db";
import { createLogger } from "@backcast/core";
import { settleRemovedEfforts } from "@backcast/goals";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { canManageConnections, syncBlocked } from "../../../../../../../lib/connections.ts";
import { WORKER_PROVIDERS } from "../../../../../../../lib/connectors.ts";
import { getConnectionPurgeQueue, getJobQueue } from "../../../../../../../lib/jobs.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

const switchForm = z.object({
  slug: z.string().min(1),
  brandId: z.uuid(),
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
  const { slug, brandId, connectionId, field, value } = parsed.data;
  const ctx = await requireWorkspace(slug);
  const outcome = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return "forbidden" as const;
    const found = await setConnectionSwitches(tx, brandId, connectionId, {
      [field]: value === "on",
    });
    return found ? ("ok" as const) : ("missing" as const);
  });
  if (outcome === "forbidden") throw new Error("Only owners and admins can change connections");
  if (outcome === "missing") notFound();
  revalidatePath(`/w/${slug}/b/${brandId}/connections`);
  // The workspace's Health page has the same switch.
  revalidatePath(`/w/${slug}/health`);
}

export interface SyncNowState {
  message?: string;
}

const log = createLogger({ fields: { service: "web", task: "sync-now" } });

const syncForm = z.object({ slug: z.string().min(1), brandId: z.uuid(), connectionId: z.uuid() });

/**
 * Queues a connection's sync now, the same job the dispatcher queues, so it never runs twice at
 * once. Owners and admins only, checked here. Only where the worker would sync it: a platform it
 * runs, loading data, with a working login that isn't backing off.
 */
export async function syncNow(_prev: SyncNowState, form: FormData): Promise<SyncNowState> {
  const parsed = syncForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: "That connection wasn't found." };
  const { slug, brandId, connectionId } = parsed.data;
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return "forbidden" as const;
    return (await listBrandConnections(tx, brandId)).find((c) => c.id === connectionId) ?? null;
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

export interface RemoveConnectionState {
  error?: string;
}

const removeForm = syncForm.extend({ removeLogins: z.literal("on").optional() });

/** Postgres's error code, on the error or the driver error it wraps. */
function pgCode(error: unknown): string | undefined {
  for (let e = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

const removeLog = createLogger({ fields: { service: "web", task: "remove-connection" } });

/**
 * Removes a connection and the data it synced, after the person confirmed it on the page. Owners
 * and admins only, checked here on every call. The connection leaves every page and report when
 * this returns, with its efforts settled and, if asked, the logins only it used deleted; a worker
 * job deletes its data afterwards (issue #25).
 */
export async function removeConnectionAction(
  _prev: RemoveConnectionState,
  form: FormData,
): Promise<RemoveConnectionState> {
  const parsed = removeForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "That connection wasn't found." };
  const { slug, brandId, connectionId, removeLogins } = parsed.data;
  const ctx = await requireWorkspace(slug);
  const attempt = () =>
    inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      const removed = await removeConnection(tx, brandId, connectionId, {
        removeLogins: removeLogins === "on",
      });
      if (!removed) return null;
      const efforts = await settleRemovedEfforts(tx, brandId, removed.efforts);
      return { efforts, logins: removed.logins };
    });
  // A sync, discovery or merge on the same rows can deadlock with the removal, and Postgres then
  // aborts one of them. Nothing is half done: the transaction rolls back, so it's tried again.
  let outcome: Awaited<ReturnType<typeof attempt>>;
  for (let tries = 1; ; tries += 1) {
    try {
      outcome = await attempt();
      break;
    } catch (error) {
      if (pgCode(error) === "40P01" && tries < 3) continue;
      removeLog.warn("remove connection failed", { connectionId, error });
      return { error: "Couldn't remove the connection. Try again shortly." };
    }
  }
  if (outcome === "forbidden") return { error: "Only owners and admins can remove a connection." };
  if (!outcome) return { error: "That connection wasn't found. It may have been removed already." };
  removeLog.info("connection removed", {
    workspaceId: ctx.workspace.id,
    connectionId,
    ...outcome,
  });
  // Its data goes in the background. A send that fails is sent again by the worker's sweep.
  try {
    await sendConnectionPurge(await getConnectionPurgeQueue(), {
      workspaceId: ctx.workspace.id,
      connectionId,
    });
  } catch (error) {
    removeLog.error(
      "remove connection: couldn't queue the purge; the worker's sweep sends it if DATABASE_SYSTEM_URL is set",
      {
        connectionId,
        error,
      },
    );
  }
  revalidatePath(`/w/${slug}/b/${brandId}`, "layout");
  return {};
}
