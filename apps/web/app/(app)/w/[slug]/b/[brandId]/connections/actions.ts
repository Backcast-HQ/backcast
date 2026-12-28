"use server";

import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  getBrand,
  listBrandConnections,
  queueBackfill,
  queueSync,
  releaseLiveIdHold,
  removeConnection,
  sendConnectionPurge,
  setConnectionSwitches,
} from "@backcast/db";
import { createLogger } from "@backcast/core";
import { settleRemovedEfforts } from "@backcast/goals";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { backfillForm, backfillProblem } from "../../../../../../../lib/backfill.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { canManageConnections, syncBlocked } from "../../../../../../../lib/connections.ts";
import { WORKER_PROVIDERS } from "../../../../../../../lib/connectors.ts";
import { getConnectionPurgeQueue, getJobQueue } from "../../../../../../../lib/jobs.ts";
import { todayIn } from "../../../../../../../lib/overview.ts";
import { syncConcurrency } from "../../../../../../../lib/sync-concurrency.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";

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
export const setSwitch = workspaceAction(
  asError,
  async function setSwitch(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = switchForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, brandId, connectionId, field, value } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      const found = await setConnectionSwitches(tx, brandId, connectionId, {
        [field]: value === "on",
      });
      if (!found) return "missing" as const;
      const connection = (await listBrandConnections(tx, brandId)).find(
        (c) => c.id === connectionId,
      );
      return { name: connection?.name ?? "" };
    });
    if (outcome === "forbidden") {
      return { error: "Only owners and admins can change connections." };
    }
    revalidatePath(`/w/${slug}/b/${brandId}/connections`);
    // The workspace's Health page has the same switch.
    revalidatePath(`/w/${slug}/health`);
    if (outcome === "missing") return { error: "That connection isn't there any more." };
    // As the switch is labeled on the page.
    const label = field === "enabled" ? "Load new data" : "Use in reports";
    return { done: `${label} turned ${value} for ${quoted(outcome.name)}.` };
  },
  { operateAs: "write" },
);

const log = createLogger({ fields: { service: "web", task: "sync-now" } });

const syncForm = z.object({ slug: z.string().min(1), brandId: z.uuid(), connectionId: z.uuid() });

/**
 * Queues a connection's sync now, the same job the dispatcher queues, so it never runs twice at
 * once. Owners and admins only, checked here. Only where the worker would sync it: a platform it
 * runs, loading data, with a working login that isn't backing off.
 */
export const syncNow = workspaceAction(
  asError,
  async function syncNow(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = syncForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That connection wasn't found." };
    const { slug, brandId, connectionId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const found = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      return (await listBrandConnections(tx, brandId)).find((c) => c.id === connectionId) ?? null;
    });
    if (found === "forbidden") return { error: "Only owners and admins can start a sync." };
    if (!found) return { error: "That connection wasn't found." };
    const why = syncBlocked(found, WORKER_PROVIDERS);
    if (why) return { error: why };
    try {
      const id = await queueSync(
        await getJobQueue(),
        { workspaceId: ctx.workspace.id, connectionId },
        await syncConcurrency(ctx.workspace),
      );
      const name = quoted(found.name);
      return {
        done: id
          ? `Sync queued for ${name}. It starts when a worker is free.`
          : `A sync is already queued for ${name}.`,
      };
    } catch (error) {
      log.warn("sync now: couldn't queue", { connectionId, error });
      return { error: "Couldn't queue a sync. Try again shortly.", again: true };
    }
  },
  { operateAs: "write" },
);

/**
 * Queues a backfill of the days asked for, on the connection's sync queue: it never runs beside
 * a sync, and waits behind one already queued. Owners and admins only, checked here, and only
 * where Sync now is offered. The range is checked against the brand's today again, since a server
 * action can be called directly; the worker then keeps each stream to its own limits.
 */
export const backfillAction = workspaceAction(
  asError,
  async function backfillAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = backfillForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "Pick a first and a last day." };
    const { slug, brandId, connectionId, from, to } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const found = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      const connection = (await listBrandConnections(tx, brandId)).find(
        (c) => c.id === connectionId,
      );
      return connection ? { connection, zone: brand.reportingTimeZone } : null;
    });
    if (found === "forbidden") return { error: "Only owners and admins can start a backfill." };
    if (!found) return { error: "That connection wasn't found." };
    const why = syncBlocked(found.connection, WORKER_PROVIDERS);
    if (why) return { error: why };
    const problem = backfillProblem(from, to, todayIn(found.zone, appNow()));
    if (problem) return { error: problem };
    try {
      const id = await queueBackfill(
        await getJobQueue(),
        { workspaceId: ctx.workspace.id, connectionId, from, to },
        await syncConcurrency(ctx.workspace),
      );
      if (!id) {
        return { error: "A sync or backfill is already waiting. Try again once it has started." };
      }
      const name = quoted(found.connection.name);
      return { done: `Backfill queued for ${name}. It starts when a worker is free.` };
    } catch (error) {
      log.warn("backfill: couldn't queue", { connectionId, error });
      return { error: "Couldn't queue the backfill. Try again shortly.", again: true };
    }
  },
);

const acceptForm = syncForm.extend({ listingId: z.uuid() });
const acceptLog = createLogger({ fields: { service: "web", task: "accept-live-id-deletions" } });

/**
 * Accepts the deletions a held live-id pass would make (ADR 0041): records who and when on its
 * listing and queues the connection's sync, which runs the pass at its start. It deletes nothing
 * itself. Owners and admins only, checked here; never an operate-as session (no `operateAs`); and
 * refused once the listing is over 7 days old. A read-only or locked workspace is refused by the
 * wrapper.
 */
export const acceptLiveIdDeletions = workspaceAction(
  asError,
  async function acceptLiveIdDeletions(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = acceptForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That check wasn't found." };
    const { slug, brandId, connectionId, listingId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      const connection = (await listBrandConnections(tx, brandId)).find(
        (c) => c.id === connectionId,
      );
      if (!connection) return { outcome: "missing" as const };
      const released = await releaseLiveIdHold(tx, {
        connectionId,
        listingId,
        userId: ctx.user.id,
        now: appNow(),
      });
      return { ...released, name: connection.name };
    });
    if (result === "forbidden") {
      return { error: "Only owners and admins can accept these deletions." };
    }
    if (result.outcome === "missing") return { error: "That check wasn't found." };
    if (result.outcome === "stale") {
      return { error: "This check is over a week old. The next weekly check will be used." };
    }
    acceptLog.info("live-id deletions accepted", {
      workspaceId: ctx.workspace.id,
      connectionId,
      listingId,
      userId: ctx.user.id,
      stream: result.stream,
    });
    revalidatePath(`/w/${slug}/health`);
    try {
      await queueSync(
        await getJobQueue(),
        { workspaceId: ctx.workspace.id, connectionId },
        await syncConcurrency(ctx.workspace),
      );
    } catch (error) {
      // Recorded: the connection's next scheduled sync runs it.
      acceptLog.warn("accept deletions: couldn't queue a sync", { connectionId, error });
    }
    return {
      done: `Deletions accepted for ${quoted(result.name)}. They're removed on its next sync.`,
    };
  },
);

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
export const removeConnectionAction = workspaceAction(
  asError,
  async function removeConnectionAction(
    _prev: ActionResult,
    form: FormData,
  ): Promise<ActionResult> {
    const parsed = removeForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That connection wasn't found." };
    const { slug, brandId, connectionId, removeLogins } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const attempt = () =>
      inWorkspace(ctx, async (tx, role) => {
        if (!canManageConnections(role)) return "forbidden" as const;
        const name = (await listBrandConnections(tx, brandId)).find(
          (c) => c.id === connectionId,
        )?.name;
        const removed = await removeConnection(tx, brandId, connectionId, {
          removeLogins: removeLogins === "on",
        });
        if (!removed) return null;
        const efforts = await settleRemovedEfforts(tx, brandId, removed.efforts);
        return { name: name ?? "Connection", efforts, logins: removed.logins };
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
        return { error: "Couldn't remove the connection. Try again shortly.", again: true };
      }
    }
    if (outcome === "forbidden")
      return { error: "Only owners and admins can remove a connection." };
    if (!outcome)
      return { error: "That connection wasn't found. It may have been removed already." };
    removeLog.info("connection removed", {
      workspaceId: ctx.workspace.id,
      connectionId,
      efforts: outcome.efforts,
      logins: outcome.logins,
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
    return { done: `${quoted(outcome.name)} removed. The data it synced is being deleted.` };
  },
);
