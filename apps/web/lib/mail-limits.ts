// Limits on emails someone signed out can have sent to an address (ADR 0065): a link that sets a new
// password, or one that proves an address. Those said to whoever asks count every address alike. Those
// that count real emails are only logged, since they'd tell who has an account.
//
// How many password links one address gets is counted with the links themselves (sendPasswordReset), so
// it goes by those that still work.
import type { RateLimiter } from "@backcast/db";
import { rateLimiter } from "./rate-limits.ts";

const MINUTE_MS = 60_000;

/** Links one client may ask for in 15 minutes, whatever the addresses. */
export const ASKS_PER_CLIENT = 20;
/** Links one client may ask for in an hour for one address, where `address` counts them. */
export const ASKS_PER_ADDRESS = 3;
/**
 * Links one address is really sent while one of them works, where `address` counts them. The count
 * starts with the first and lasts as long as a link does.
 */
export const MAILS_PER_ADDRESS = 3;
/** Different addresses the install sends a link in an hour. */
export const ADDRESSES_PER_HOUR = 200;

export interface MailLimits {
  /**
   * Counts an ask. Seconds to wait, or 0. A client that's had too many uses up nobody's allowance: the
   * address isn't counted then.
   */
  ask(address: string, client: string | null): Promise<number>;
  /**
   * Whether an email may go to an address now. Ask before making its link, and only once the person has
   * been answered. "no" is for the log alone.
   */
  mayMail(address: string): Promise<boolean>;
  /** Counts an email on its way. False when the install has mailed too many different addresses. */
  mailed(address: string): Promise<boolean>;
}

/**
 * `kind` names the counts. With `address`, each address's are counted here too: `minutes` is how long
 * the emailed link works.
 */
export function mailLimits(kind: string, address?: { minutes: number }): MailLimits {
  const limiter = (name: string, limit: number, windowMs: number): RateLimiter =>
    rateLimiter({ scope: `${kind}:${name}`, limit, windowMs });
  const perClient = limiter("client", ASKS_PER_CLIENT, 15 * MINUTE_MS);
  const perAsker = limiter("asker", ASKS_PER_ADDRESS, 60 * MINUTE_MS);
  const perMailbox = limiter("mailbox", MAILS_PER_ADDRESS, (address?.minutes ?? 1) * MINUTE_MS);
  // An address counts toward the install once an hour, however often it's mailed: a few known accounts
  // can't use up everyone's.
  const seen = limiter("seen", 1, 60 * MINUTE_MS);
  const install = limiter("install", ADDRESSES_PER_HOUR, 60 * MINUTE_MS);
  return {
    async ask(to, client) {
      const stopped = client ? await perClient.hit(client) : 0;
      if (stopped > 0 || !address) return stopped;
      // With no trusted proxy to say who's asking, everyone who asks for an address shares its count.
      return perAsker.hit(client ? `${to} ${client}` : to);
    },
    mayMail: async (to) => !address || (await perMailbox.wait(to)) === 0,
    async mailed(to) {
      if ((await seen.hit(to)) === 0 && (await install.hit("install")) > 0) {
        // Not mailed, so not seen: or the next ask would get past.
        await seen.reset(to);
        return false;
      }
      // Last, so nothing is counted for an email that never went.
      return !address || (await perMailbox.hit(to)) === 0;
    },
  };
}
