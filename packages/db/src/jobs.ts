// Background jobs run on pg-boss (ADR 0008), in its own `pgboss` schema. The migrate step installs
// and upgrades that schema as the owner; the web app and worker only ever read and write its rows,
// so they connect as backcast_app with no DDL rights and fail fast if the schema is behind.
import { PgBoss, type ConstructorOptions, type SendOptions, type WorkOptions } from "pg-boss";
import pg from "pg";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { APP_ROLE, SYSTEM_ROLE } from "./roles.ts";
import type { ScopedTx } from "./tenant.ts";

export const JOBS_SCHEMA = "pgboss";

/**
 * Installs or upgrades the jobs schema, then lets the app and system roles use it. Run by the
 * migrate step as the schema owner; safe to run again. An upgrade may queue background work (index
 * builds) that only an owner instance runs, so this waits for all of it before returning.
 */
export async function installJobs(
  adminUrl: string,
  opts: { timeoutMs?: number } = {},
): Promise<void> {
  const boss = new PgBoss({
    connectionString: adminUrl,
    schema: JOBS_SCHEMA,
    migrate: true,
    supervise: false,
    schedule: false,
    bamIntervalSeconds: 10,
    max: 2,
  });
  const errors: unknown[] = [];
  boss.on("error", (error) => errors.push(error));
  await boss.start();
  try {
    await waitForUpgradeWork(boss, opts.timeoutMs ?? 30 * 60_000);
  } finally {
    await boss.stop({ graceful: true, close: true });
  }
  // Grants run every time, so a table a pg-boss upgrade adds is granted too. Rows only: the roles
  // never create, alter or drop anything here.
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const roles = `${APP_ROLE}, ${SYSTEM_ROLE}`;
    await client.query(`grant usage on schema ${JOBS_SCHEMA} to ${roles}`);
    await client.query(
      `grant select, insert, update, delete on all tables in schema ${JOBS_SCHEMA} to ${roles}`,
    );
    await client.query(`grant usage, select on all sequences in schema ${JOBS_SCHEMA} to ${roles}`);
    await client.query(`grant execute on all functions in schema ${JOBS_SCHEMA} to ${roles}`);
    // And whatever the owner creates here later (an upgrade's background work, a manual repair).
    const defaults = `alter default privileges in schema ${JOBS_SCHEMA}`;
    await client.query(`${defaults} grant select, insert, update, delete on tables to ${roles}`);
    await client.query(`${defaults} grant usage, select on sequences to ${roles}`);
    await client.query(`${defaults} grant execute on functions to ${roles}`);
  } finally {
    await client.end();
  }
}

/** Waits until pg-boss has no upgrade work pending or running; throws if any of it failed. */
async function waitForUpgradeWork(boss: PgBoss, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = await boss.getBamStatus();
    const count = (s: string) => status.find((r) => r.status === s)?.count ?? 0;
    if (count("failed") > 0) {
      const failed = (await boss.getBamEntries()).filter((e) => e.status === "failed");
      throw new Error(
        `pg-boss upgrade work failed: ${failed.map((e) => `${e.name} (${e.error ?? "no error"})`).join("; ")}`,
      );
    }
    if (count("pending") === 0 && count("in_progress") === 0) return;
    if (Date.now() > deadline) {
      throw new Error("pg-boss upgrade work is still running; run `backcast migrate up` again");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * A payload field: an id, a date, or one of a fixed set of values. Never free text, amounts, names
 * or credentials: the jobs schema has no RLS, so any workspace's app role can read every payload.
 */
type JobField = z.ZodUUID | z.ZodISODate | z.ZodEnum | z.ZodLiteral;
export type JobPayloadShape = Record<string, JobField | z.ZodOptional<JobField>>;

export interface JobDefinition<S extends JobPayloadShape = JobPayloadShape> {
  name: string;
  payload: z.ZodObject<S, z.core.$strict>;
}

const definitions = new Map<string, z.ZodType>();

const allowedField = (field: z.ZodType): boolean => {
  const def = field.def as { type: string; format?: string; innerType?: z.ZodType };
  if (def.type === "optional" && def.innerType) return allowedField(def.innerType);
  if (def.type === "enum" || def.type === "literal") return true;
  return def.type === "string" && (def.format === "uuid" || def.format === "date");
};

/**
 * Declares a job and its payload. Every queue the app uses is declared once, and sends to it are
 * checked against the payload: ids, dates and fixed values only (ADR 0008).
 */
export function defineJob<S extends JobPayloadShape>(name: string, shape: S): JobDefinition<S> {
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(name)) {
    throw new Error(`job ${name}: names are lowercase words joined by dots`);
  }
  if (definitions.has(name)) throw new Error(`job ${name} is already defined`);
  for (const [key, field] of Object.entries(shape)) {
    if (!allowedField(field)) {
      throw new Error(`job ${name}: ${key} must be a uuid, a date or a fixed value (ADR 0008)`);
    }
  }
  const payload = z.strictObject(shape);
  definitions.set(name, payload);
  return { name, payload };
}

/** The app's jobs. A queue that isn't here can't be created or sent to. */
export const jobs = {
  demoLoad: defineJob("demo.load", {}),
  /** Finds connections due a sync and queues them, fairly across workspaces. Runs on a schedule. */
  syncDispatch: defineJob("sync.dispatch", {}),
  /**
   * Syncs one connection's streams, or, with `from` and `to`, backfills those days only (a
   * backfill a person asked for). One queue, so a backfill and a sync never run at once.
   */
  syncConnection: defineJob("sync.connection", {
    workspaceId: z.uuid(),
    connectionId: z.uuid(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  }),
  /** Fetches the day's FX reference rates. Runs on a schedule. */
  fxRefresh: defineJob("fx.refresh", {}),
  /** Asks GitHub for Backcast's newest releases (issue #192). Runs daily unless turned off. */
  updateCheck: defineJob("update.check", {}),
  /** Deletes query log rows past their keeping time. Runs on a schedule. */
  queryLogsSweep: defineJob("query_logs.sweep", {}),
  /**
   * Ends operate-as sessions whose time or link ran out, and tells the host of each end (ADR
   * 0030). Runs on a schedule.
   */
  operateAsSweep: defineJob("operate_as.sweep", {}),
  /** Drops warehouse months past the retention settings (ADR 0025). Runs on a schedule. */
  warehouseRetention: defineJob("warehouse.retention", {}),
  /** Carries out one recorded Shopify shop/redact request. */
  shopifyRedact: defineJob("shopify.redact", { workspaceId: z.uuid(), redactionId: z.uuid() }),
  /** Sends shopify.redact again for requests not yet done. Runs on a schedule. */
  shopifyRedactSweep: defineJob("shopify.redact_sweep", {}),
  /** Deletes a removed connection's data in batches, then the connection (issue #25). */
  connectionPurge: defineJob("connection.purge", {
    workspaceId: z.uuid(),
    connectionId: z.uuid(),
  }),
  /** Sends connection.purge again for removed connections still there. Runs on a schedule. */
  connectionPurgeSweep: defineJob("connection.purge_sweep", {}),
  /** Deletes a workspace whose scheduled deletion has come (ADR 0039). */
  workspacePurge: defineJob("workspace.purge", { workspaceId: z.uuid() }),
  /** Emails owners of newly scheduled deletions and sends due purges. Runs on a schedule. */
  workspacePurgeSweep: defineJob("workspace.purge_sweep", {}),
  /** Emails one owner or admin that a connection went down, or recovered. */
  connectionAlertEmail: defineJob("connection_alert.email", {
    workspaceId: z.uuid(),
    alertId: z.uuid(),
    userId: z.uuid(),
    kind: z.enum(["down", "recovered"]),
  }),
  /** Checks connections with alert work left: closes healed ones, sends lost emails. Scheduled. */
  connectionAlertSweep: defineJob("connection_alert.sweep", {}),
} as const;

const checkDefined = (name: unknown) => {
  if (typeof name !== "string" || !definitions.has(name)) {
    throw new Error(`job ${String(name)} is not defined; add it with defineJob`);
  }
};

/** A dead-letter queue is a queue too: it must be a defined job. */
const checkOptions = (options: unknown) => {
  const deadLetter = (options as { deadLetter?: unknown } | null | undefined)?.deadLetter;
  if (deadLetter !== undefined && deadLetter !== null) checkDefined(deadLetter);
};

// pg-boss stores a missing payload as null; both sides read it as {}.
const checkPayload = (name: unknown, data: unknown, options?: unknown) => {
  checkDefined(name);
  checkOptions(options);
  const result = (definitions.get(name as string) as z.ZodType).safeParse(data ?? {});
  if (!result.success) {
    throw new Error(`job ${String(name)}: payload refused: ${z.prettifyError(result.error)}`);
  }
};

/** Sends a job with a payload checked against its definition. */
export function sendJob<S extends JobPayloadShape>(
  boss: PgBoss,
  job: JobDefinition<S>,
  payload: z.input<JobDefinition<S>["payload"]>,
  options?: SendOptions,
): Promise<string | null> {
  return boss.send(job.name, job.payload.parse(payload), options);
}

/**
 * The shop/redact queue, made by whichever starts first, the web app (which sends) or the worker.
 * One queued and one running per request (singletonKey), retried with backoff; the sweep sends it
 * again after that, until it's done.
 */
export async function createShopRedactQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.shopifyRedact.name, {
    policy: "stately",
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 30 * 60,
  });
}

/** Queues a recorded shop/redact request's job, at most one queued per request. */
export function sendShopRedaction(
  boss: PgBoss,
  ids: { workspaceId: string; redactionId: string },
): Promise<string | null> {
  return sendJob(boss, jobs.shopifyRedact, ids, { singletonKey: ids.redactionId });
}

/**
 * The purge queue, made by whichever starts first, the web app (which sends) or the worker. One
 * queued and one running per connection (singletonKey), retried with backoff; the sweep sends it
 * again after that, until the connection is gone.
 */
export async function createConnectionPurgeQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.connectionPurge.name, {
    policy: "stately",
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    // Each batch is its own transaction, so a purge cut off here resumes where it stopped.
    expireInSeconds: 60 * 60,
  });
}

/** Queues a removed connection's purge, at most one queued per connection. */
export function sendConnectionPurge(
  boss: PgBoss,
  ids: { workspaceId: string; connectionId: string },
): Promise<string | null> {
  return sendJob(boss, jobs.connectionPurge, ids, { singletonKey: ids.connectionId });
}

export async function createWorkspacePurgeQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.workspacePurge.name, {
    policy: "stately",
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    // Each step is its own transaction, so a purge cut off here starts again where it stopped.
    expireInSeconds: 2 * 60 * 60,
  });
}

/** Queues a workspace's purge, at most one queued per workspace. */
export function sendWorkspacePurge(
  boss: PgBoss,
  ids: { workspaceId: string },
): Promise<string | null> {
  return sendJob(boss, jobs.workspacePurge, ids, { singletonKey: ids.workspaceId });
}

/**
 * The connection alert email queue: one queued and one running per email (singletonKey), retried
 * with backoff when the SMTP server surely took nothing.
 */
export async function createConnectionAlertQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.connectionAlertEmail.name, {
    policy: "stately",
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 5 * 60,
  });
}

/** Queues one connection alert email, at most one queued per episode, kind and person. */
export function sendConnectionAlertEmail(
  boss: PgBoss,
  email: {
    workspaceId: string;
    alertId: string;
    userId: string;
    kind: "down" | "recovered";
  },
): Promise<string | null> {
  return sendJob(boss, jobs.connectionAlertEmail, email, {
    singletonKey: `${email.alertId}:${email.kind}:${email.userId}`,
  });
}

/**
 * Creates the sync queue if it isn't there, with the options the worker works it under. Both the
 * worker and the web app call it, so "Sync now" works before the worker's first start.
 */
export async function createSyncQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.syncConnection.name, {
    // One queued and one running per connection (singletonKey): dispatching again while a sync
    // runs queues one follow-up, never a pile.
    policy: "stately",
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    // A job's whole run, incremental and backfill, is cut off at 25 minutes (the worker's
    // DEFAULT_TIMEOUT_MS); the job expires a little after, which also aborts its signal.
    expireInSeconds: SYNC_JOB_EXPIRE_SECONDS,
  });
}

/** When a sync job expires: past it, a run that never finished has surely stopped. */
export const SYNC_JOB_EXPIRE_SECONDS = 30 * 60;

/** A sync job waiting in the queue: new, or waiting to be tried again. */
export interface QueuedSyncJob {
  workspaceId: string;
  connectionId: string;
}

/**
 * The sync jobs waiting in the queue now (pg-boss's created and retry states), oldest first, in one
 * workspace or every one. Only workspaces the caller can see count: every one as backcast_system,
 * and only its own inside a workspace as backcast_app, though the jobs schema has no RLS. pg-boss's
 * tables are read here and nowhere else, so their layout stays this module's business.
 */
export async function queuedSyncJobs(
  tx: Pick<ScopedTx, "execute">,
  opts: { workspaceId?: string | undefined } = {},
): Promise<QueuedSyncJob[]> {
  const { rows } = await tx.execute<{ workspace_id: string; connection_id: string }>(sql`
    select (j.data ->> 'workspaceId')::uuid as workspace_id,
           (j.data ->> 'connectionId')::uuid as connection_id
    from ${sql.identifier(JOBS_SCHEMA)}.job j
    join workspaces w on w.id = (j.data ->> 'workspaceId')::uuid
    where j.name = ${jobs.syncConnection.name}
      and j.state in ('created', 'retry')
      ${opts.workspaceId === undefined ? sql`` : sql`and w.id = ${opts.workspaceId}`}
    order by j.created_on, j.id
  `);
  return rows.map((r) => ({ workspaceId: r.workspace_id, connectionId: r.connection_id }));
}

/**
 * What a workspace may run at once without a host's number: the worker's default, which plugin-api
 * names SYNC_CONCURRENCY_DEFAULT. A number above it is also held to syncRoom.
 */
const USUAL_SYNCS = 2;

/**
 * The most syncs one workspace may run at once and still leave others as many slots as there are
 * workers: one less than each running worker's slots, added up. Zero until a worker has been heard
 * from: pg-boss records what each instance works on its heartbeat, every 30 seconds.
 */
export async function syncRoom(boss: PgBoss): Promise<number> {
  let room = 0;
  let page = await boss.getInstances();
  while (page.length > 0) {
    for (const { live, workers } of page) {
      if (!live) continue;
      for (const w of workers) {
        if (w.queue === jobs.syncConnection.name) room += w.localConcurrency - 1;
      }
    }
    page = await boss.getInstances({ after: (page.at(-1) as { id: string }).id });
  }
  return room;
}

/**
 * How a sync job is queued: keyed by the connection, so the queue's stately policy keeps one queued
 * and one running per connection, and grouped by workspace, so the worker's per-workspace cap holds
 * (ADR 0008). `concurrency`, a host's own number for the workspace, goes with the job as its
 * group's tier, cut to syncRoom so no workspace can take every slot. Without it the worker's
 * default applies.
 */
async function syncOptions(
  boss: PgBoss,
  ids: { workspaceId: string; connectionId: string },
  concurrency: number | undefined,
): Promise<SendOptions> {
  const options = { singletonKey: ids.connectionId, group: { id: ids.workspaceId } };
  if (concurrency === undefined) return options;
  const limit =
    concurrency <= USUAL_SYNCS
      ? concurrency
      : Math.min(concurrency, Math.max(USUAL_SYNCS, await syncRoom(boss)));
  return { ...options, group: { ...options.group, tier: String(limit) } };
}

/**
 * Queues one connection's sync, as the dispatcher and "Sync now" both do. `concurrency` is how many
 * syncs a host lets the workspace run at once (plugin-api: askSyncConcurrency), if it says. Returns
 * the job's id, or null when one is already queued.
 */
export async function queueSync(
  boss: PgBoss,
  sync: { workspaceId: string; connectionId: string },
  concurrency?: number,
): Promise<string | null> {
  return sendJob(boss, jobs.syncConnection, sync, await syncOptions(boss, sync, concurrency));
}

/**
 * How far back a backfill a person asks for may reach: twelve months, the restatement window
 * AGENTS.md allows on backfill. Each stream also stops at its own `backfillDays`.
 */
export const BACKFILL_MAX_DAYS = 365;

/**
 * Queues a backfill of one connection over `from`..`to`, on the sync queue under the same key and
 * group as its syncs: never at the same time as one, and at most one waiting. `concurrency` is as
 * for queueSync. Returns the job's id, or null when a sync or backfill of the connection is already
 * waiting.
 */
export async function queueBackfill(
  boss: PgBoss,
  backfill: { workspaceId: string; connectionId: string; from: string; to: string },
  concurrency?: number,
): Promise<string | null> {
  if (backfill.from > backfill.to) {
    throw new Error(`backfill: ${backfill.from} is after ${backfill.to}`);
  }
  const options = await syncOptions(boss, backfill, concurrency);
  return sendJob(boss, jobs.syncConnection, backfill, options);
}

/**
 * Works a job's queue one job at a time, handing the handler a parsed payload and the job's
 * signal, which pg-boss aborts when the job expires or the worker stops: pass it to anything slow.
 */
export function workJob<S extends JobPayloadShape>(
  boss: PgBoss,
  job: JobDefinition<S>,
  handler: (
    payload: z.output<JobDefinition<S>["payload"]>,
    job: { signal: AbortSignal },
  ) => Promise<void>,
  options: Omit<WorkOptions, "batchSize"> = {},
): Promise<string> {
  return boss.work(job.name, { ...options, batchSize: 1 }, async ([received]) => {
    if (received) {
      await handler(job.payload.parse(received.data ?? {}), { signal: received.signal });
    }
  });
}

export interface JobQueueOptions {
  /** Run maintenance (expiry, retention, retries). One per deployment is enough: the worker. */
  supervise?: boolean;
  /** Run cron schedules. The worker does; the web app only sends jobs. */
  schedule?: boolean;
  max?: number;
  /** How often it says it's running, and what it works (syncRoom): 30 seconds unless set. */
  heartbeatSeconds?: number;
  /**
   * Hears every error a job handler throws, in full: log it here. pg-boss stores only the job's
   * name and the error's class, since the jobs schema has no RLS and messages can hold client data.
   */
  onJobError?: (job: string, error: unknown) => void;
}

/**
 * A pg-boss instance for the web app or worker, not yet started. It never installs or migrates the
 * schema and never rebuilds indexes (both need the owner); start() fails if the schema is behind.
 * Queues are never partitioned, so creating one only inserts a row.
 */
export function jobQueue(url: string, opts: JobQueueOptions = {}): PgBoss {
  const options: ConstructorOptions = {
    connectionString: url,
    schema: JOBS_SCHEMA,
    migrate: false,
    createSchema: false,
    reindex: false,
    supervise: opts.supervise ?? false,
    schedule: opts.schedule ?? false,
    max: opts.max ?? 4,
    ...(opts.heartbeatSeconds ? { instanceHeartbeatSeconds: opts.heartbeatSeconds } : {}),
  };
  const boss = new PgBoss(options);
  // A partitioned queue creates a table, which these roles can't: refuse it here, not in production.
  // Every way in for a payload or a queue is checked against the job definitions, so nothing but
  // ids, dates and fixed values reaches the jobs schema, whichever method a caller uses. Results
  // and error messages are kept out too (see work, complete and fail below).
  const target = boss as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  // A check throws to refuse the call, and may return replacement arguments.
  const guard = (method: string, check: (args: unknown[]) => unknown) => {
    const original = target[method];
    if (!original) throw new Error(`pg-boss has no ${method}`);
    target[method] = (...args: unknown[]) => {
      let call: unknown[];
      try {
        const replaced = check(args);
        call = Array.isArray(replaced) ? replaced : args;
      } catch (error) {
        return Promise.reject(error);
      }
      return original.apply(boss, call);
    };
  };
  const nameDataOptions = (args: unknown[]) => {
    const [first, data, options] = args;
    if (first !== null && typeof first === "object") {
      const request = first as { name?: unknown; data?: unknown; options?: unknown };
      checkPayload(request.name, request.data, request.options);
    } else {
      checkPayload(first, data, options);
    }
  };
  for (const method of [
    "send",
    "sendAfter",
    "sendThrottled",
    "sendDebounced",
    "update",
    "upsert",
  ]) {
    guard(method, nameDataOptions);
  }
  guard("insert", ([name, inserts]) => {
    for (const j of Array.isArray(inserts) ? inserts : [undefined]) {
      checkPayload(name, (j as { data?: unknown } | undefined)?.data, j);
    }
  });
  guard("flow", ([flowJobs]) => {
    for (const j of Array.isArray(flowJobs) ? flowJobs : [undefined]) {
      const f = j as { name?: unknown; data?: unknown; options?: unknown } | undefined;
      checkPayload(f?.name, f?.data, f?.options);
    }
  });
  guard("schedule", ([name, , data, options]) => checkPayload(name, data, options));
  guard("publish", ([event]) => {
    throw new Error(`publish (${String(event)}): send to a defined job instead`);
  });
  guard("createQueue", ([name, options]) => {
    if ((options as { partition?: boolean } | undefined)?.partition) {
      throw new Error(`queue ${String(name)}: partitioned queues need DDL (ADR 0008)`);
    }
    checkDefined(name);
    checkOptions(options);
  });
  guard("updateQueue", ([name, options]) => {
    checkDefined(name);
    checkOptions(options);
  });
  for (const method of ["complete", "fail"]) {
    guard(method, ([name, , data]) => {
      if (data !== undefined && data !== null) {
        throw new Error(`${method} (${String(name)}): job output is not stored (ADR 0008)`);
      }
    });
  }
  // A handler's result is dropped, and an error is stored as its class alone.
  guard("work", (args) => {
    const name = args[0];
    checkDefined(name);
    const handler = args.at(-1);
    if (typeof handler !== "function") return;
    const wrapped = async (...received: unknown[]) => {
      try {
        await (handler as (...a: unknown[]) => unknown)(...received);
      } catch (error) {
        opts.onJobError?.(String(name), error);
        const kind = error instanceof Error ? error.name : typeof error;
        // No cause on purpose: pg-boss would store it, and its message can hold client data.
        // eslint-disable-next-line preserve-caught-error
        throw new Error(`${String(name)} failed (${kind}); see the worker log`);
      }
    };
    return [...args.slice(0, -1), wrapped];
  });
  return boss;
}
