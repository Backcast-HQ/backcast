// The demo workspace, loaded on first boot when BACKCAST_DEMO=on (the quick start sets it). A job,
// not a startup step: it survives a restart mid-load, and an exclusive queue means two workers
// booting together load it once.
import { jobs, sendJob, workJob, type Connection } from "@backcast/db";
import type { PgBoss } from "pg-boss";

export const DEMO_QUEUE = jobs.demoLoad.name;

export interface DemoDeps {
  boss: PgBoss;
  db: Connection;
  log: { info: (msg: string, fields?: Record<string, unknown>) => void };
  isLoaded: (db: Connection) => Promise<boolean>;
  load: (db: Connection, opts: { log: (line: string) => void }) => Promise<number>;
}

/** Whether BACKCAST_DEMO turns the demo on. Anything but on, off or unset is a mistake. */
export function demoEnabled(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "off") return false;
  if (value === "on") return true;
  throw new Error(`BACKCAST_DEMO must be "on" or "off", not "${value}"`);
}

/** Registers the demo load and queues it if the demo isn't loaded yet. */
export async function startDemo(deps: DemoDeps): Promise<void> {
  const { boss, db, log } = deps;
  await boss.createQueue(DEMO_QUEUE, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    // A full year loads in one to two minutes on a CI runner. A load cut off by a crash or SIGKILL
    // stays active until it expires and is retried, so keep this short, but past every real load:
    // CI's quick-start check fails a load that takes longer.
    expireInSeconds: 5 * 60,
  });
  await workJob(boss, jobs.demoLoad, async () => {
    log.info("loading the demo workspace");
    const rows = await deps.load(db, { log: (line) => log.info(`demo: ${line}`) });
    log.info("demo workspace loaded", { rows });
  });
  if (await deps.isLoaded(db)) {
    log.info("demo workspace already loaded");
    return;
  }
  // The queue is exclusive: null means a load is already queued, running or waiting to retry.
  const id = await sendJob(boss, jobs.demoLoad, {});
  log.info(id ? "demo load queued" : "demo load already queued or running");
}
