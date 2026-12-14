// Deleting a workspace (ADR 0039). An owner or a host schedules it; the sweep, every five minutes,
// emails the owners once per request and sends `workspace.purge` for each workspace whose time has
// come. The purge shreds the workspace's data keys and credentials, deletes its warehouse rows a
// connection, table and month at a time (the connection purge), then the workspace itself and the
// accounts left in no workspace, and tells the owners it's done. Each step only deletes what's
// still there, so a purge cut off anywhere is finished by the next run.
import { clipName, workspaceBaseUrl, type EmailMessage } from "@backcast/core/email";
import {
  createWorkspacePurgeQueue,
  deletionOverdue,
  jobs,
  sendWorkspacePurge,
  shredWorkspaceSecrets,
  workJob,
  type Connection,
  type DeletionNotice,
  type PurgedWorkspace,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";
import { purgeConnection } from "./connection-purge.ts";

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
};

export interface WorkspacePurgeDeps {
  db: Connection;
  system: Pick<SystemDatabase, "workspaceDeletions">;
  log: Log;
  /** Whether email is set up; without it the emails are logged as skipped, not sent. */
  canSend: () => boolean;
  mail: (message: EmailMessage) => Promise<void>;
  env?: Record<string, string | undefined>;
}

export type WorkspacePurgeResult =
  | { outcome: "purged"; connections: number; rows: number; accountsDeleted: number }
  /** Not due: cancelled, moved later, or already gone. */
  | { outcome: "skipped" };

const when = (d: Date) =>
  `${new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(d)} UTC`;

const workspaceLabel = (name: string) => `"${clipName(name) || "your workspace"}"`;

/** The email that tells an owner a deletion is scheduled, and how to cancel it. */
export function scheduledEmail(
  notice: DeletionNotice,
  to: string,
  settingsUrl: string | null,
): EmailMessage {
  const name = workspaceLabel(notice.workspaceName);
  const who =
    notice.origin === "host"
      ? "The service hosting it"
      : notice.requestedBy
        ? clipName(notice.requestedBy.name ?? "") || notice.requestedBy.email
        : "An owner";
  const lines = [
    `${who} asked to delete the Backcast workspace ${name}.`,
    "",
    `It will be deleted on ${when(notice.deleteAfter)}. Until then it's locked: nothing syncs, and`,
    "its pages, API keys and share links are closed.",
    "",
    "Deleting removes every brand, connection, report and target in it, all its synced data and",
    "stored credentials, and the accounts of people who belong to no other workspace. It can't be",
    "undone once it starts.",
    "",
    settingsUrl
      ? `If this is a mistake, any owner can cancel it before then in the workspace's settings: ${settingsUrl}`
      : "If this is a mistake, any owner can cancel it before then in the workspace's settings.",
  ];
  return {
    to,
    subject: `${name} will be deleted on ${when(notice.deleteAfter)}`,
    text: lines.join("\n"),
  };
}

/** The email that tells an owner the workspace is gone. */
export function purgedEmail(done: PurgedWorkspace, to: string): EmailMessage {
  const name = workspaceLabel(done.workspaceName);
  return {
    to,
    subject: `${name} has been deleted`,
    text: [
      `The Backcast workspace ${name} has been deleted, as scheduled.`,
      "",
      "Its brands, connections, reports, targets, synced data and stored credentials are gone, as",
      "are the accounts of people who belonged to no other workspace.",
    ].join("\n"),
  };
}

/**
 * Purges one workspace whose deletion has come. Does nothing to one that isn't due. Throws on a
 * failure, and stops between steps once `signal` aborts, so the job retries from where it got to.
 */
export async function purgeWorkspace(
  deps: Pick<WorkspacePurgeDeps, "db" | "system" | "log" | "canSend" | "mail">,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WorkspacePurgeResult> {
  const { db, system, log } = deps;
  // The tombstone and the data keys first: from here no stored credential can be opened.
  if (!(await system.workspaceDeletions.start(workspaceId))) return { outcome: "skipped" };
  const connectionIds = await db.tenant.withWorkspace(workspaceId, (tx) =>
    shredWorkspaceSecrets(tx, workspaceId),
  );
  let rows = 0;
  for (const connectionId of connectionIds) {
    signal?.throwIfAborted();
    const purged = await purgeConnection({ db, log }, { workspaceId, connectionId }, signal);
    if (purged.outcome === "purged") rows += purged.rows;
  }
  signal?.throwIfAborted();
  const done = await system.workspaceDeletions.finish(workspaceId);
  if (!done) return { outcome: "skipped" };
  log.info("workspace purged", {
    workspaceId,
    connections: connectionIds.length,
    rows,
    accountsDeleted: done.accountsDeleted,
  });
  // The data is gone: a failed email is logged, not retried.
  if (deps.canSend()) {
    for (const owner of done.owners) {
      try {
        await deps.mail(purgedEmail(done, owner.email));
      } catch (error) {
        log.error("could not email an owner that their workspace was deleted", {
          workspaceId,
          error,
        });
      }
    }
  } else {
    log.warn("email is off: owners weren't told their workspace was deleted", { workspaceId });
  }
  return {
    outcome: "purged",
    connections: connectionIds.length,
    rows,
    accountsDeleted: done.accountsDeleted,
  };
}

/** Every five minutes. */
export const WORKSPACE_PURGE_SWEEP_CRON = "*/5 * * * *";

/**
 * Emails the owners of each newly scheduled deletion (once per request: it's claimed first, so a
 * failed send isn't repeated), then sends the purge for each workspace whose time has come.
 * Returns how many of each.
 */
export async function sweepWorkspaceDeletions(
  deps: Omit<WorkspacePurgeDeps, "db"> & {
    send: (ids: { workspaceId: string }) => Promise<unknown>;
    now?: () => Date;
  },
): Promise<{ announced: number; sent: number }> {
  const { system, log } = deps;
  const env = deps.env ?? process.env;
  let announced = 0;
  for (const notice of await system.workspaceDeletions.unannounced(100)) {
    if (!(await system.workspaceDeletions.markAnnounced(notice.workspaceId, notice.requestedAt))) {
      continue;
    }
    announced += 1;
    if (!deps.canSend()) {
      log.warn("email is off: owners weren't told their workspace is scheduled for deletion", {
        workspaceId: notice.workspaceId,
      });
      continue;
    }
    const home = workspaceBaseUrl(env, notice.workspaceSlug);
    for (const owner of notice.owners) {
      try {
        await deps.mail(scheduledEmail(notice, owner.email, home ? `${home}/settings` : null));
      } catch (error) {
        log.error("could not email an owner that their workspace will be deleted", {
          workspaceId: notice.workspaceId,
          error,
        });
      }
    }
  }
  const due = await system.workspaceDeletions.due(500);
  for (const d of due) await deps.send({ workspaceId: d.workspaceId });
  const now = deps.now?.() ?? new Date();
  const late = due.filter((d) => deletionOverdue(d.deleteAfter, now));
  if (late.length > 0) {
    log.error("workspaces over a day past their deletion are still not purged", {
      workspaces: late.map((d) => d.workspaceId),
    });
  }
  return { announced, sent: due.length };
}

/** Registers the purge job and its sweep. Needs the system role. */
export async function startWorkspacePurges(
  deps: WorkspacePurgeDeps & { boss: PgBoss },
): Promise<void> {
  const { boss } = deps;
  await createWorkspacePurgeQueue(boss);
  await workJob(boss, jobs.workspacePurge, async ({ workspaceId }, job) => {
    await purgeWorkspace(deps, workspaceId, job.signal);
  });
  await boss.createQueue(jobs.workspacePurgeSweep.name, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 60,
    expireInSeconds: 5 * 60,
  });
  await workJob(boss, jobs.workspacePurgeSweep, async () => {
    await sweepWorkspaceDeletions({ ...deps, send: (ids) => sendWorkspacePurge(boss, ids) });
  });
  await boss.schedule(jobs.workspacePurgeSweep.name, WORKSPACE_PURGE_SWEEP_CRON);
}
