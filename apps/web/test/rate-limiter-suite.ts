// What every RateLimiter must do, run against each one: in memory (lib/throttle.ts) and in Postgres
// (@backcast/db). The sign-in limits rely on exactly this, whichever counts.
import type { RateLimiter, RateLimitSpec } from "@backcast/db";
import { describe, expect, it } from "vitest";

/** Makes a limiter for one test. Each call must give a limiter with no counts yet. */
export type MakeLimiter = (spec: RateLimitSpec) => RateLimiter | Promise<RateLimiter>;

let made = 0;
/** A scope no other test has used, so limiters sharing one database start empty. */
const fresh = (limit: number, windowMs: number): RateLimitSpec => ({
  scope: `suite-${process.pid}-${(made += 1)}`,
  limit,
  windowMs,
});

export function rateLimiterSuite(name: string, make: MakeLimiter): void {
  describe(`${name} rate limiter`, () => {
    it("allows the limit, then says how long to wait", async () => {
      const t = await make(fresh(3, 60_000));
      expect([await t.hit("a", 0), await t.hit("a", 1), await t.hit("a", 2)]).toEqual([0, 0, 0]);
      expect(await t.hit("a", 10_000)).toBe(50);
      // A refused attempt doesn't count, or push the window out.
      expect(await t.hit("a", 20_000)).toBe(40);
      // Other keys have their own count.
      expect(await t.hit("b", 10_000)).toBe(0);
    });

    it("checks a key without counting it", async () => {
      const t = await make(fresh(2, 60_000));
      expect(await t.wait("a", 0)).toBe(0);
      expect(await t.wait("a", 0)).toBe(0);
      await t.hit("a", 0);
      expect(await t.wait("a", 1)).toBe(0);
      await t.hit("a", 1);
      expect(await t.wait("a", 30_000)).toBe(30);
      expect(await t.wait("a", 60_000)).toBe(0);
    });

    it("starts a new window once the old one ends", async () => {
      const t = await make(fresh(1, 1000));
      expect(await t.hit("a", 0)).toBe(0);
      expect(await t.hit("a", 999)).toBe(1);
      expect(await t.hit("a", 1000)).toBe(0);
      expect(await t.hit("a", 1500)).toBe(1);
    });

    it("forgets a key on reset", async () => {
      const t = await make(fresh(1, 1000));
      await t.hit("a", 0);
      await t.reset("a");
      expect(await t.hit("a", 1)).toBe(0);
      // Resetting a key it never saw is fine.
      await expect(t.reset("never")).resolves.toBeUndefined();
    });

    it("never lets more than the limit through, however many hit at once", async () => {
      const t = await make(fresh(10, 60_000));
      const waits = await Promise.all(Array.from({ length: 50 }, () => t.hit("busy", 5)));
      expect(waits.filter((w) => w === 0)).toHaveLength(10);
      expect(waits.filter((w) => w === 60)).toHaveLength(40);
    });
  });
}
