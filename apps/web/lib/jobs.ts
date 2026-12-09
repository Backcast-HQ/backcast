import "server-only";
import { createLogger } from "@backcast/core";
import { createSyncQueue, jobQueue } from "@backcast/db";

type JobQueue = ReturnType<typeof jobQueue>;

const log = createLogger({ fields: { service: "web", task: "jobs" } });

// The web app only sends jobs: no maintenance, no schedules, a pool of two. Started on first use,
// and kept on globalThis so dev reloads reuse it instead of opening another pool each time.
const holder = globalThis as typeof globalThis & {
  backcastJobQueue?: Promise<JobQueue> | undefined;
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
