import { OAUTH_PROVIDERS } from "./oauth.ts";

/**
 * The line under the sign-in button. A provider that asks for more than read access says why, from
 * its entry in OAUTH_PROVIDERS. Pasting instead is the disclosure below it.
 */
export function signInNote(provider: string): string {
  const reason = OAUTH_PROVIDERS[provider]?.fullAccessReason;
  return `Backcast only reads data.${reason ? ` ${reason}` : ""}`;
}

/** What a sign-in that came back says, in fixed words: never anything the platform sent. */
export const OAUTH_OUTCOMES: Readonly<Record<string, string>> = {
  denied: "Sign-in was canceled, so nothing was added.",
  scope:
    "Google signed you in, but without permission to read this product: its box was unticked on Google's screen, so nothing was added. Sign in again and leave it ticked.",
  failed: "Signing in didn't work, so nothing was added. Try again, or paste credentials below.",
  product:
    "The app you signed in through doesn't have the platform product this connector needs, so the platform refused its permissions and nothing was added. Sign in through an app that has it: the connector's docs say which product that is.",
  shop: "Enter the shop's myshopify.com domain to sign in.",
  noaccounts:
    "That sign-in worked, but it reaches no accounts Backcast can connect. Try signing in as someone else.",
  testaccess:
    "That sign-in worked, but the Google Cloud project that owns this Google client has only Test access to the Google Ads API, which can't read real accounts. Give the project Explorer, Basic or Standard access, then sign in again: https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
  forbidden: "Only owners and admins can add connections.",
  read_only: "This workspace is read only, so nothing was added.",
  none: "Tick at least one Google product to sign in for.",
};

/**
 * Why a product chosen in "Connect Google" got no login, by the reason the callback gave (fixed
 * words, never Google's): its scope wasn't granted, or its login reached nothing or failed.
 */
export function skippedProduct(name: string, reason: string): string {
  if (reason === "scope") {
    return `Google didn't allow Backcast to read ${name}: its box was unticked on Google's screen. Sign in again with it ticked to add it.`;
  }
  if (reason === "noaccounts") {
    return `This Google account reaches no ${name} accounts Backcast can connect.`;
  }
  if (reason === "testaccess") return OAUTH_OUTCOMES.testaccess ?? "";
  return `Signing in for ${name} didn't work. Try again, or connect it from its own page.`;
}
