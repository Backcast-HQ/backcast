// The limiters behind the sign-in limits (sign-in, sign-up, verification emails). Each is chosen on
// first use, so `next build` needs no environment:
// - a host's rateLimiter service, if a plugin sets one, given keys already hashed;
// - otherwise Postgres, whenever the system role's database is set (every real install: sign-in
//   needs it too), so every web replica counts against one allowance;
// - otherwise this process's memory, as before.
import {
  hashedKeys,
  postgresRateLimiter,
  type RateLimiter,
  type RateLimitSpec,
} from "@backcast/db";
import { getSystemDb } from "./db.ts";
import { hostServices } from "./plugins.ts";
import { memoryRateLimiter } from "./throttle.ts";

function chosen(spec: RateLimitSpec): RateLimiter {
  const hosted = hostServices().rateLimiter;
  const secret = process.env.BACKCAST_AUTH_SECRET;
  if (hosted) {
    if (!secret) throw new Error("BACKCAST_AUTH_SECRET must be set");
    return hashedKeys(hosted({ ...spec }), spec.scope, secret);
  }
  if (!process.env.DATABASE_SYSTEM_URL) return memoryRateLimiter(spec);
  if (!secret) throw new Error("BACKCAST_AUTH_SECRET must be set");
  return postgresRateLimiter(getSystemDb().rateLimits, spec, secret);
}

/** A limiter for `spec`, counting wherever the install counts (see above). */
export function rateLimiter(spec: RateLimitSpec): RateLimiter {
  let limiter: RateLimiter | undefined;
  const use = () => (limiter ??= chosen(spec));
  return {
    hit: async (key, now) => use().hit(key, now),
    wait: async (key, now) => use().wait(key, now),
    reset: async (key) => use().reset(key),
  };
}
