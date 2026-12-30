// Work that must not hold up an answer, or show in how long it takes.
import { after } from "next/server";

/** Runs `task` once the response is sent, or at once outside a request. A failure goes to `failed`. */
export function later(task: () => Promise<void>, failed: (error: unknown) => void): void {
  const run = () => task().catch(failed);
  try {
    after(run);
  } catch {
    void run();
  }
}
