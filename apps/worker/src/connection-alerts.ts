// Connection alerts (migration 0030): after every sync, and on a sweep, the worker checks whether
// the connection went down or recovered, and emails each owner and admin who hasn't turned them
// off, once per episode. One job per email, recorded as it's sent and retried only when the SMTP
// server surely took nothing, so a person gets each alert once (twice only if the database fails
// to record a send that worked). Without email set up, the alert is logged instead.
import { clipName, sentNothing, workspaceBaseUrl, type EmailMessage } from "@backcast/core/email";
import {
  alertRecipient,
  checkConnectionAlert,
  alertRecipients,
  connectionAlertDetails,
  createConnectionAlertQueue,
  jobs,
  markConnectionAlertSent,
  recordAlertEmail,
  sendConnectionAlertEmail,
  workJob,
  type ConnectionAlertDetails,
  type ConnectionAlertKind,
  type Connection,
  type DueConnectionAlert,
  type SystemDatabase,
} from "@backcast/db";
import type { PgBoss } from "pg-boss";

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
};

export interface AlertEmailJob {
  workspaceId: string;
  alertId: string;
  userId: string;
  kind: ConnectionAlertKind;
}

export interface ConnectionAlertDeps {
  db: Connection;
  log: Log;
  /** Whether email is set up; without it alerts are logged, not sent. */
  canSend: () => boolean;
  /** Queues one email's job. */
  queue: (email: AlertEmailJob) => Promise<unknown>;
  now?: () => Date;
}

/**
 * Checks one connection and hands each email that's now due to its jobs. Returns how many emails
 * were queued. Never sends anything itself.
 */
export async function checkConnection(
  deps: ConnectionAlertDeps,
  ids: { workspaceId: string; connectionId: string },
): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const due = await deps.db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    checkConnectionAlert(tx, ids.workspaceId, ids.connectionId, now),
  );
  let queued = 0;
  for (const d of due) queued += await notify(deps, ids, d, now);
  return queued;
}

async function notify(
  deps: ConnectionAlertDeps,
  ids: { workspaceId: string; connectionId: string },
  due: DueConnectionAlert,
  now: Date,
): Promise<number> {
  const { db, log } = deps;
  const fields = { ...ids, alertId: due.alertId, kind: due.kind };
  const mark = () =>
    db.tenant.withWorkspace(ids.workspaceId, (tx) => markConnectionAlertSent(tx, due, now));
  const recipients = await db.tenant.withWorkspace(ids.workspaceId, (tx) => alertRecipients(tx));
  if (!deps.canSend()) {
    // Marked first, so another check doesn't log it again.
    if (await mark()) {
      log.warn(
        due.kind === "down"
          ? "connection is down; not emailed, since email isn't set up (BACKCAST_SMTP_URL)"
          : "connection recovered; not emailed, since email isn't set up (BACKCAST_SMTP_URL)",
        { ...fields, recipients: recipients.length },
      );
    }
    return 0;
  }
  // Queued first, then marked: a crash in between queues them again on the next check, and each
  // person's email is recorded as it's sent, so a second job for it sends nothing.
  for (const r of recipients) {
    await deps.queue({
      workspaceId: ids.workspaceId,
      alertId: due.alertId,
      userId: r.userId,
      kind: due.kind,
    });
  }
  if (!(await mark())) return 0;
  if (recipients.length === 0) {
    log.info("connection alert has no one to email: every owner and admin turned them off", fields);
  } else {
    log.info("connection alert emails queued", { ...fields, recipients: recipients.length });
  }
  return recipients.length;
}

/** "under an hour", "5 hours", "3 days". */
export function downFor(from: Date, to: Date): string {
  const hours = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 3_600_000));
  if (hours < 1) return "under an hour";
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return `${Math.floor(hours / 24)} days`;
}

/** "2026-12-09 14:05 UTC". */
const stamp = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

const REASONS = {
  reauth:
    "A login for this account needs someone to sign in again. Nothing syncs until someone does.",
  failing: "Its last syncs failed, so new data isn't loading.",
} as const;

/**
 * One alert email, plain text. Names come from the platform and from people: each is cut to one
 * short line that can't carry a link. It says what broke in a sentence, never the error itself.
 */
export function connectionAlertEmail(input: {
  to: string;
  kind: ConnectionAlertKind;
  alert: ConnectionAlertDetails;
  /** The platform's name for people, e.g. "Google Ads". */
  platform: string;
  /** The workspace's own address, e.g. "https://backcast.example.com/w/acme" (workspaceBaseUrl). */
  workspace: string;
  now: Date;
}): EmailMessage {
  const { alert, platform, workspace: home } = input;
  const account = clipName(alert.connectionName) || "an account";
  const brand = clipName(alert.brandName) || "a brand";
  const workspace = clipName(alert.workspaceName) || "your workspace";
  const link = `${home}/b/${alert.brandId}/connections#connection-${alert.connectionId}`;
  const settings = `${home}/settings/notifications`;
  const footer = [
    `You get these emails as an owner or admin of ${workspace} on Backcast. To turn them off: ${settings}`,
  ];
  if (input.kind === "down") {
    return {
      to: input.to,
      subject: `Connection down: ${platform} for ${brand}`,
      text: [
        `The ${platform} connection "${account}" for ${brand} stopped syncing.`,
        "",
        REASONS[alert.reason],
        `Down since ${stamp(alert.openedAt)}.`,
        "",
        `Open the connection: ${link}`,
        "",
        "You'll get one more email when it's syncing again.",
        "",
        ...footer,
      ].join("\n"),
    };
  }
  return {
    to: input.to,
    subject: `Connection recovered: ${platform} for ${brand}`,
    text: [
      `The ${platform} connection "${account}" for ${brand} is syncing again, after ${downFor(alert.openedAt, alert.closedAt ?? input.now)} down.`,
      "",
      `Open the connection: ${link}`,
      "",
      ...footer,
    ].join("\n"),
  };
}

export interface AlertEmailDeps {
  db: Connection;
  log: Log;
  canSend: () => boolean;
  mail: (message: EmailMessage) => Promise<void>;
  /** The platform's name for people. */
  platform: (provider: string) => string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  /** The workspace's custom domain (ADR 0063), or null for its usual address. Never rejects. */
  originFor?: (workspaceId: string) => Promise<string | null>;
}

/**
 * Sends one alert email, checking first that the person still gets them. A failure the SMTP server
 * surely took nothing from throws, so the job retries; any other is logged and not retried, since
 * the email may have arrived.
 */
export async function sendAlertEmail(
  deps: AlertEmailDeps,
  job: AlertEmailJob,
): Promise<"sent" | "skipped"> {
  const { db, log } = deps;
  const fields = { workspaceId: job.workspaceId, alertId: job.alertId, kind: job.kind };
  // Asked before the transaction, so a slow host never holds its locks.
  const custom = (await deps.originFor?.(job.workspaceId)) ?? null;
  // One transaction around the send: the email's record commits only if it went (or may have),
  // so a retry after a refused send sends it, and a second job for it waits, then sends nothing.
  return db.tenant.withWorkspace(job.workspaceId, async (tx) => {
    const alert = await connectionAlertDetails(tx, job.alertId);
    const to = await alertRecipient(tx, job.userId);
    // The connection was removed, or the person left, lost the role or turned alerts off.
    if (!alert || !to) return "skipped";
    // A "down" goes out only once its episode is marked queued, so the check that closes it knows
    // a "recovered" must follow. Not marked yet: wait for the check that queued it. Closed before
    // it was marked: no "recovered" will follow, so sending this one would leave it hanging.
    if (job.kind === "down" && !alert.downSentAt) {
      if (alert.closedAt) return "skipped";
      throw new Error("connection alert not marked yet; retrying");
    }
    const home = custom ?? workspaceBaseUrl(deps.env ?? process.env, alert.workspaceSlug);
    if (!deps.canSend() || !home) {
      log.warn("connection alert not emailed: email isn't set up (BACKCAST_SMTP_URL)", fields);
      return "skipped";
    }
    // Already sent to them.
    if (!(await recordAlertEmail(tx, job))) return "skipped";
    const message = connectionAlertEmail({
      to,
      kind: job.kind,
      alert,
      platform: deps.platform(alert.provider),
      workspace: home,
      now: deps.now?.() ?? new Date(),
    });
    try {
      await deps.mail(message);
    } catch (error) {
      // Rolls the record back, and the job retries.
      if (sentNothing(error)) throw error;
      log.error(
        "connection alert email may not have arrived; not retried, to avoid sending twice",
        {
          ...fields,
          error: error instanceof Error ? error.name : "unknown",
        },
      );
      return "skipped";
    }
    return "sent";
  });
}

/** Every fifteen minutes. */
export const CONNECTION_ALERT_SWEEP_CRON = "*/15 * * * *";
/** Connections checked per sweep; the rest wait for the next. */
const SWEEP_LIMIT = 500;

/** Checks every connection with alert work left. Returns how many emails were queued. */
export async function sweepConnectionAlerts(
  deps: ConnectionAlertDeps & { system: Pick<SystemDatabase, "pendingConnectionAlerts"> },
): Promise<number> {
  let queued = 0;
  for (const ids of await deps.system.pendingConnectionAlerts(SWEEP_LIMIT)) {
    try {
      queued += await checkConnection(deps, ids);
    } catch (error) {
      // One connection's trouble doesn't stop the rest.
      deps.log.error("connection alert check failed", { ...ids, error });
    }
  }
  return queued;
}

/**
 * Registers the email job and the sweep, and returns the check the sync job runs after each sync.
 * Without the system role there's no sweep: alerts still go after each sync.
 */
export async function startConnectionAlerts(
  deps: Omit<ConnectionAlertDeps, "queue"> &
    Omit<AlertEmailDeps, "db" | "log" | "canSend"> & {
      boss: PgBoss;
      system: Pick<SystemDatabase, "pendingConnectionAlerts"> | undefined;
    },
): Promise<(ids: { workspaceId: string; connectionId: string }) => Promise<number>> {
  const { boss, system } = deps;
  await createConnectionAlertQueue(boss);
  await workJob(boss, jobs.connectionAlertEmail, async (job) => {
    await sendAlertEmail(deps, job);
  });
  const checkDeps: ConnectionAlertDeps = {
    ...deps,
    queue: (email) => sendConnectionAlertEmail(boss, email),
  };
  if (system) {
    await boss.createQueue(jobs.connectionAlertSweep.name, {
      policy: "exclusive",
      retryLimit: 3,
      retryDelay: 300,
      expireInSeconds: 15 * 60,
    });
    await workJob(boss, jobs.connectionAlertSweep, async () => {
      await sweepConnectionAlerts({ ...checkDeps, system });
    });
    await boss.schedule(jobs.connectionAlertSweep.name, CONNECTION_ALERT_SWEEP_CRON);
  } else {
    deps.log.warn("connection alerts aren't swept: DATABASE_SYSTEM_URL is not set");
  }
  return (ids) => checkConnection(checkDeps, ids);
}
