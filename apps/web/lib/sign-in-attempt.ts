// The limits on trying passwords, the same for every form that takes one (sign-in, a held Google or
// Microsoft sign-in, and confirming an address): one count for an account, whichever is used.
//
// Better Auth's own limiter can't tell callers apart with IP tracking off, so its HTTP sign-in and
// sign-up routes are disabled in @backcast/auth, and the forms count attempts themselves. Every attempt
// counts against the client's address, when a trusted proxy gives one (BACKCAST_TRUSTED_PROXY_HOPS);
// without one X-Forwarded-For is ignored, as the client could have written it, and Next gives server
// actions no socket address. Only failed sign-ins count against an account: per browser where the
// account signed in before (a device cookie), else per address where there is one, else for the account
// alone. So someone guessing can't spend the owner's attempts and lock them out, even with no address to
// tell them apart. Every web process shares the counts (lib/rate-limits.ts).
import { cookies, headers } from "next/headers";
import { noteSignIn } from "./audit-sign-ins.ts";
import { secureCookie } from "./operate-as-cookie.ts";
import { rateLimiter } from "./rate-limits.ts";
import {
  DEVICE_COOKIE_SECONDS,
  deviceCookieName,
  deviceId,
  failedSignInKey,
  newDeviceToken,
} from "./sign-in-device.ts";
import { requestClient, tooMany } from "./sign-in-request.ts";
import { forgetHeldSession, heldSession } from "./workspace-session.ts";

const WINDOW_MS = 15 * 60_000;
const perClient = rateLimiter({ scope: "auth:client", limit: 50, windowMs: WINDOW_MS });
const failedSignIns = rateLimiter({ scope: "auth:failed", limit: 10, windowMs: WINDOW_MS });

/** Said when the attempt limits can't be counted: the attempt is refused, never let through. */
export const LIMITS_UNAVAILABLE = "Sign-in is unavailable for a moment. Try again shortly.";

/** Logs a limit that couldn't be counted, by the error's class only. */
function limitFailed(error: unknown): void {
  console.warn("sign-in limit not counted:", error instanceof Error ? error.name : "unknown");
}

/** Counts an attempt against the client alone. What to say instead of going on, or null. */
export async function clientRefusal(): Promise<string | null> {
  try {
    const client = await requestClient();
    return tooMany(client ? await perClient.hit(client) : 0);
  } catch (error) {
    limitFailed(error);
    return LIMITS_UNAVAILABLE;
  }
}

/** An attempt at an account's password, once the limits let it be tried. */
export interface SignInAttempt {
  /**
   * The password was wrong: counts against the account. What to say instead when that can't be
   * counted, or null. `wrong: false` for a failure that wasn't about what was typed, which isn't
   * noted in an audit log.
   */
  failed(wrong?: boolean): Promise<string | null>;
  /** It was right, and they're signed in: forgets the failures, and knows this browser from now on. */
  succeeded(): Promise<void>;
}

/** Begins an attempt at `address`'s password, or says why not: too many, or they can't be counted. */
export async function beginAttempt(address: string): Promise<SignInAttempt | { refused: string }> {
  const client = await requestClient();
  // A browser where this account signed in before counts its failures apart (sign-in-device.ts).
  const jar = await cookies();
  const secret = process.env.BACKCAST_AUTH_SECRET;
  const deviceCookie = secret ? deviceCookieName(address, secret) : null;
  const deviceToken = deviceCookie ? jar.get(deviceCookie)?.value : undefined;
  const device = secret ? deviceId(deviceToken, address, secret) : null;
  const account = failedSignInKey(address, { device, client });
  let counts: [number, number];
  try {
    counts = await Promise.all([failedSignIns.wait(account), client ? perClient.hit(client) : 0]);
  } catch (error) {
    limitFailed(error);
    return { refused: LIMITS_UNAVAILABLE };
  }
  const refused = tooMany(Math.max(...counts));
  if (refused) return { refused };
  return {
    async failed(wrong = true) {
      // For the audit logs of the account's workspaces, if there's such an account: looked up after
      // the answer, which is the same either way.
      if (wrong) noteSignIn("auth.sign_in_failed", { email: address }, await headers());
      // A failure that can't be counted fails closed: the answer says nothing about the password.
      try {
        await failedSignIns.hit(account);
        return null;
      } catch (error) {
        limitFailed(error);
        return LIMITS_UNAVAILABLE;
      }
    },
    async succeeded() {
      // A provider's session for someone else in this browser (ADR 0064) isn't this person's.
      if ((await heldSession())?.user.email !== address) forgetHeldSession(jar);
      // Signed in already: a reset that fails only leaves fewer attempts until the window ends.
      await failedSignIns.reset(account).catch(limitFailed);
      if (secret && deviceCookie) {
        // Kept, or made on this browser's first sign-in as the account, and renewed for a year.
        const token = device && deviceToken ? deviceToken : newDeviceToken(address, secret);
        jar.set(deviceCookie, token, {
          httpOnly: true,
          sameSite: "lax",
          secure: secureCookie(),
          path: "/",
          maxAge: DEVICE_COOKIE_SECONDS,
        });
      }
    },
  };
}
