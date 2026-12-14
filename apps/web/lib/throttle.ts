// A fixed-window attempt counter, in this process's memory: each web process counts its own. The
// sign-in limits count in Postgres instead whenever there's a database (lib/rate-limits.ts), so
// every replica shares them; this one serves without a database, in tests, and for the proxy's
// share link limits, which run before every share page and stay per process.
import type { RateLimiter } from "@backcast/db";

export interface ThrottleOptions {
  /** Attempts allowed per key in one window. */
  limit: number;
  windowMs: number;
  /**
   * Keys kept, at most. Past it, ended windows go first, then the oldest keys that aren't blocked;
   * a blocked key is never dropped, so flooding other keys can't lift a block.
   */
  maxKeys?: number;
}

interface Window {
  start: number;
  count: number;
}

export class Throttle {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #maxKeys: number;
  readonly #windows = new Map<string, Window>();

  constructor(opts: ThrottleOptions) {
    this.#limit = opts.limit;
    this.#windowMs = opts.windowMs;
    this.#maxKeys = opts.maxKeys ?? 10_000;
  }

  /** Seconds until the key may try again, or 0 if it may now. Counts nothing. */
  wait(key: string, now = Date.now()): number {
    const w = this.#windows.get(key);
    if (!w || this.#ended(w, now) || w.count < this.#limit) return 0;
    return Math.ceil((w.start + this.#windowMs - now) / 1000);
  }

  /** Counts an attempt. Returns 0 if it's allowed, or the seconds until the key may try again. */
  hit(key: string, now = Date.now()): number {
    let w = this.#windows.get(key);
    if (!w || this.#ended(w, now)) {
      w = { start: now, count: 0 };
      this.#windows.delete(key);
      this.#windows.set(key, w);
      this.#prune(now);
    }
    if (w.count >= this.#limit) return this.wait(key, now);
    w.count += 1;
    return 0;
  }

  /** Forgets a key, after a successful sign-in. */
  reset(key: string): void {
    this.#windows.delete(key);
  }

  #ended(w: Window, now: number): boolean {
    return now - w.start >= this.#windowMs;
  }

  #prune(now: number): void {
    if (this.#windows.size <= this.#maxKeys) return;
    for (const [key, w] of this.#windows) {
      if (this.#ended(w, now)) this.#windows.delete(key);
    }
    // Maps iterate in insertion order, and a new window is re-inserted, so the first is oldest.
    for (const [key, w] of this.#windows) {
      if (this.#windows.size <= this.#maxKeys) break;
      if (w.count < this.#limit) this.#windows.delete(key);
    }
  }
}

/** A RateLimiter that counts in this process's memory, with a Throttle. */
export function memoryRateLimiter(opts: ThrottleOptions): RateLimiter {
  const t = new Throttle(opts);
  return {
    hit: async (key, now) => t.hit(key, now),
    wait: async (key, now) => t.wait(key, now),
    reset: async (key) => t.reset(key),
  };
}
