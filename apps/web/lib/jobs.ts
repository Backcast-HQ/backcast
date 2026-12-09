import "server-only";
import { createLogger } from "@backcast/core";
import {
  createConnectionPurgeQueue,
  createShopRedactQueue,
  createSyncQueue,
  jobQueue,
} from "@backcast/db";

type JobQueue = ReturnType<typeof jobQueue>;

const log = createLogger({ fields: { service: "web", task: "jobs" } });

// The web app only sends jobs: no maintenance, no schedules, a pool of two. Started on first use,
// and kept on globalThis so dev reloads reuse it instead of opening another pool each time.
const holder = globalThis as typeof globalThis & {
  backcastJobQueue?: Promise<JobQueue> | undefined;
  backcastShopRedactQueue?: Promise<void> | undefined;
  backcastConnectionPurgeQueue?: Promise<void> | undefined;
};

export function getJobQueue(): Promise<JobQueue> {
  holder.backcastJobQueue ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL must be set");
    const boss = jobQueue(url, { max: 2 });
    boss.on("error", (error: unknown) => log.warn("job queue error", { error }));
    await boss.start();
    // So a sync can be queued before the worker has ever started; the worker works it later.
    await createSyncQueue(boss);
    return boss;
  })().catch((error: unknown) => {
    // Try again on the next request, not never.
    holder.backcastJobQueue = undefined;
    throw error;
  });
  return holder.backcastJobQueue;
}

/** The job queue with the shop/redact queue made, so a request can be queued before the worker starts. */
export async function getShopRedactQueue(): Promise<JobQueue> {
  const boss = await getJobQueue();
  holder.backcastShopRedactQueue ??= createShopRedactQueue(boss).catch((error: unknown) => {
    holder.backcastShopRedactQueue = undefined;
    throw error;
  });
  await holder.backcastShopRedactQueue;
  return boss;
}

/** The job queue with the purge queue made, so a removal can be queued before the worker starts. */
export async function getConnectionPurgeQueue(): Promise<JobQueue> {
  const boss = await getJobQueue();
  holder.backcastConnectionPurgeQueue ??= createConnectionPurgeQueue(boss).catch(
    (error: unknown) => {
      holder.backcastConnectionPurgeQueue = undefined;
      throw error;
    },
  );
  await holder.backcastConnectionPurgeQueue;
  return boss;
}
