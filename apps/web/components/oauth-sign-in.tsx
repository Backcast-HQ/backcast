import { Alert, Button, Field, Input } from "@backcast/ui";
import type { OAuthFamily } from "../lib/oauth.ts";
import { signInNote } from "../lib/oauth-copy.ts";

const FAMILY_NAMES: Record<OAuthFamily, string> = {
  google: "Google",
  meta: "Meta",
  shopify: "Shopify",
};

/** What a sign-in that came back says, in fixed words: never anything the platform sent. */
export const OAUTH_OUTCOMES: Readonly<Record<string, string>> = {
  denied: "Sign-in was cancelled, so nothing was added.",
  failed: "Signing in didn't work, so nothing was added. Try again, or paste credentials below.",
  shop: "Enter the shop's myshopify.com domain to sign in.",
  noaccounts:
    "That sign-in worked, but it reaches no accounts Backcast can connect. Try signing in as someone else.",
  forbidden: "Only owners and admins can add connections.",
};

/**
 * Sign in with the platform, when the operator has set up its app. A plain GET form to the start
 * route, so it works without JavaScript; Shopify asks which shop first.
 */
export function OAuthSignIn({
  provider,
  family,
  slug,
  clientId,
  outcome,
}: {
  provider: string;
  family: OAuthFamily;
  slug: string;
  clientId: string;
  outcome: string | undefined;
}) {
  const message = outcome ? OAUTH_OUTCOMES[outcome] : undefined;
  return (
    <form
      method="get"
      action={`/api/connect/start/${provider}`}
      className="flex flex-col gap-3 border-b border-sunken pb-4"
    >
      {message ? (
        <Alert tone="warning" role="status">
          {message}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      {family === "shopify" ? (
        <Field id="oauth-shop" label="Shop domain" help="Such as example.myshopify.com">
          <Input
            id="oauth-shop"
            name="shop"
            required
            autoComplete="off"
            spellCheck={false}
            aria-describedby="oauth-shop-help"
          />
        </Field>
      ) : null}
      <Button type="submit" className="sm:self-start">
        Sign in with {FAMILY_NAMES[family]}
      </Button>
      <p className="text-xs text-muted">{signInNote(provider)}</p>
    </form>
  );
}
