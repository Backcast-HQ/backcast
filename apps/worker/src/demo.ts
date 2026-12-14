// The demo workspace, loaded on first boot when BACKCAST_DEMO=on (the quick start sets it). A job,
// not a startup step: it survives a restart mid-load, and an exclusive queue means two workers
// booting together load it once.
import { jobs, sendJob, workJob, type AdvisoryLock, type Connection } from "@backcast/db";
import type { PgBoss } from "pg-boss";

export const DEMO_QUEUE = jobs.demoLoad.name;

/**
 * The demo queue. A running load keeps its job alive with a heartbeat (pg-boss touches it every
 * half interval), so a load cut off by a crash or SIGKILL is retried within about three minutes,
 * however long loads take. The expiry is only a backstop for a load that hangs: a full year takes
 * one to two minutes on a CI runner, and far longer on a small VPS, a Raspberry Pi or an emulated
 * image. Past it, pg-boss fails the job and stops waiting, and the load stops at its next step.
 */
export const DEMO_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 60 * 60,
  heartbeatSeconds: 60,
};

export interface DemoDeps {
  boss: PgBoss;
  db: Connection;
  log: { info: (msg: string, fields?: Record<string, unknown>) => void };
  /** Held while an attempt checks and loads, so one load runs at a time across every worker. */
  lock: Pick<AdvisoryLock, "run">;
  isLoaded: (db: Connection) => Promise<boolean>;
  load: (
    db: Connection,
    opts: { log: (line: string) => void; signal: AbortSignal },
  ) => Promise<number>;
}

/** Whether BACKCAST_DEMO turns the demo on. Anything but on, off or unset is a mistake. */
export function demoEnabled(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "off") return false;
  if (value === "on") return true;
  throw new Error(`BACKCAST_DEMO must be "on" or "off", not "${value}"`);
}

/**
 * One attempt of the demo job. It waits for a load still running elsewhere (an attempt pg-boss
 * gave up on, or another worker's), then loads only if the demo isn't loaded by then, so a retry
 * never loads beside or after a load that finished. The load stops at its next step once the job
 * is no longer this worker's (`signal`).
 */
export async function runDemoLoad(
  deps: Omit<DemoDeps, "boss">,
  signal: AbortSignal,
): Promise<void> {
  const { db, log } = deps;
  await deps.lock.run(async () => {
    if (await deps.isLoaded(db)) {
      log.info("demo workspace already loaded by an earlier attempt");
      return;
    }
    signal.throwIfAborted();
    log.info("loading the demo workspace");
    const rows = await deps.load(db, { log: (line) => log.info(`demo: ${line}`), signal });
    log.info("demo workspace loaded", { rows });
  });
}

/** Registers the demo load and queues it if the demo isn't loaded yet. */
export async function startDemo(deps: DemoDeps): Promise<void> {
  const { boss, db, log } = deps;
  await boss.createQueue(DEMO_QUEUE, { policy: "exclusive", ...DEMO_QUEUE_OPTIONS });
  // createQueue leaves a queue that's already there as it was: bring one an earlier version made
  // (a five-minute expiry and no heartbeat) up to these options.
  await boss.updateQueue(DEMO_QUEUE, DEMO_QUEUE_OPTIONS);
  // A job keeps the options it was queued with, retries included: cancel one an earlier version
  // queued, or left waiting to retry, so the send below queues one with these.
  const stale = (await boss.findJobs(DEMO_QUEUE, { queued: true }))
    .filter(
      (job) =>
        job.expireInSeconds !== DEMO_QUEUE_OPTIONS.expireInSeconds ||
        job.heartbeatSeconds !== DEMO_QUEUE_OPTIONS.heartbeatSeconds,
    )
    .map((job) => job.id);
  if (stale.length > 0) await boss.cancel(DEMO_QUEUE, stale);
  await workJob(boss, jobs.demoLoad, (_payload, job) => runDemoLoad(deps, job.signal));
  if (await deps.isLoaded(db)) {
    log.info("demo workspace already loaded");
    return;
  }
  // The queue is exclusive: null means a load is already queued, running or waiting to retry.
  const id = await sendJob(boss, jobs.demoLoad, {});
  log.info(id ? "demo load queued" : "demo load already queued or running");
}
