import { OAUTH_PROVIDERS } from "./oauth.ts";

/**
 * The line under the sign-in button. A provider that asks for more than read access says why, from
 * its entry in OAUTH_PROVIDERS.
 */
export function signInNote(provider: string): string {
  const reason = OAUTH_PROVIDERS[provider]?.fullAccessReason;
  return `Backcast only reads data.${reason ? ` ${reason}` : ""} Or paste credentials instead:`;
}

/** What a sign-in that came back says, in fixed words: never anything the platform sent. */
export const OAUTH_OUTCOMES: Readonly<Record<string, string>> = {
  denied: "Sign-in was canceled, so nothing was added.",
  scope:
    "Google signed you in, but without permission to read this product: its box was unticked on Google's screen, so nothing was added. Sign in again and leave it ticked.",
  failed: "Signing in didn't work, so nothing was added. Try again, or paste credentials below.",
  shop: "Enter the shop's myshopify.com domain to sign in.",
  noaccounts:
    "That sign-in worked, but it reaches no accounts Backcast can connect. Try signing in as someone else.",
  testaccess:
    "That sign-in worked, but the Google Cloud project that owns this Google client has only Test access to the Google Ads API, which can't read real accounts. Give the project Explorer, Basic or Standard access, then sign in again: https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
  forbidden: "Only owners and admins can add connections.",
  read_only: "This workspace is read only, so nothing was added.",
};
