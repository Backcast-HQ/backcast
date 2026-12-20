import "server-only";
import { callbackPath, nonceLedger, type OAuthFamily } from "./oauth.ts";

/**
 * The cookie holding the nonce a sign-in's state pairs with, only sent to the callbacks. One per
 * sign-in, named by its nonce, so sign-ins started in two tabs don't overwrite each other.
 */
export function oauthCookie(nonce: string): string {
  return `backcast_oauth_${nonce}`;
}
export const OAUTH_COOKIE_PATH = "/api/connect/callback";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

/** Signs and checks the state; the session secret, under its own derived key. */
export function stateSecret(): string {
  return env("BACKCAST_AUTH_SECRET");
}

/** Where a platform sends the person back. Register this URL in the platform's app settings. */
export function redirectUri(family: OAuthFamily): string {
  return new URL(callbackPath(family), env("BACKCAST_BASE_URL")).toString();
}

export function secureCookies(): boolean {
  return env("BACKCAST_BASE_URL").startsWith("https:");
}

// One web process per install keeps the used nonces in memory; with more, the cookie still binds
// a state to one browser, and the platform's code works only once.
const ledger = nonceLedger();

/** True the first time a sign-in's nonce comes back; false after. */
export function useNonce(nonce: string, expiresMs: number): boolean {
  return ledger(nonce, expiresMs);
}
