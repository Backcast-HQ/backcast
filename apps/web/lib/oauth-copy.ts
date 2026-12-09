import { OAUTH_PROVIDERS } from "./oauth.ts";

/**
 * The line under the sign-in button. A provider that asks for more than read access says why, from
 * its entry in OAUTH_PROVIDERS.
 */
export function signInNote(provider: string): string {
  const reason = OAUTH_PROVIDERS[provider]?.fullAccessReason;
  return `Backcast only reads data.${reason ? ` ${reason}` : ""} Or paste credentials instead:`;
}
