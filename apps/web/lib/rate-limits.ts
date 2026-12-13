// The limiters behind the sign-in limits (sign-in, sign-up, verification emails). Each is chosen on
// first use, so `next build` needs no environment:
// - a host's rateLimiter service, if a plugin sets one, given keys already hashed;
// - otherwise Postgres, whenever the system role's database is set (every real install: sign-in
//   needs it too), so every web replica counts against one allowance;
// - otherwise this process's memory, as before.
import {
  hashedKeys,
  postgresRateLimiter,
  systemDatabase,
  type RateLimiter,
  type RateLimitSpec,
  type SystemDatabase,
} from "@backcast/db";
import { hostServices } from "./plugins.ts";
import { memoryRateLimiter } from "./throttle.ts";

let counts: SystemDatabase | undefined;

/** The counts pool's size, and how long an attempt waits for one of its connections. */
export const COUNTS_POOL = { max: 5, connectionTimeoutMillis: 5_000 } as const;

/**
 * The limits' own small pool, apart from getSystemDb's: a flood of sign-in attempts then waits on
 * these connections, never on the ones API keys, share links and invitations are checked with.
 * Past the timeout the attempt fails, and the forms refuse it, rather than queueing forever.
 */
function countsDb(url: string): SystemDatabase {
  counts ??= systemDatabase(url, COUNTS_POOL);
  return counts;
}

function chosen(spec: RateLimitSpec): RateLimiter {
  const hosted = hostServices().rateLimiter;
  const secret = process.env.BACKCAST_AUTH_SECRET;
  if (hosted) {
    if (!secret) throw new Error("BACKCAST_AUTH_SECRET must be set");
    return hashedKeys(hosted({ ...spec }), spec.scope, secret);
  }
  const url = process.env.DATABASE_SYSTEM_URL;
  if (!url) return memoryRateLimiter(spec);
  if (!secret) throw new Error("BACKCAST_AUTH_SECRET must be set");
  return postgresRateLimiter(countsDb(url).rateLimits, spec, secret);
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
