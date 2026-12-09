import { Alert, Button, Field, Input } from "@backcast/ui";
import type { OAuthFamily } from "../lib/oauth.ts";
import type { SignInChoice, SignInOptions } from "../lib/sign-in-apps.ts";
import { signInNote } from "../lib/oauth-copy.ts";

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none";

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
 * Sign in with the platform, through one of the workspace's apps (or the server's Google client).
 * A plain GET form to the start route, so it works without JavaScript; Shopify asks which shop
 * first. With more than one app the person picks which to sign in through, and for Google Ads
 * which developer token, any client with any token.
 */
export function OAuthSignIn({
  provider,
  family,
  slug,
  brandId,
  outcome,
  choices,
}: {
  choices: SignInOptions;
  provider: string;
  family: OAuthFamily;
  slug: string;
  brandId: string;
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
      <input type="hidden" name="brandId" value={brandId} />
      <Picker
        id="oauth-app"
        name="app"
        label={family === "google" ? "Google client" : "App"}
        help={
          family === "google"
            ? "The OAuth client to sign in through."
            : "The app to sign in through."
        }
        choices={choices.apps}
      />
      {choices.tokens ? (
        <Picker
          id="oauth-token"
          name="token"
          label="Developer token"
          help="The manager account's developer token to make requests under."
          choices={choices.tokens}
        />
      ) : null}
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

/** A picker when there's a choice to make; with one choice, a hidden field. */
function Picker({
  id,
  name,
  label,
  help,
  choices,
}: {
  id: string;
  name: string;
  label: string;
  help: string;
  choices: readonly SignInChoice[];
}) {
  if (choices.length > 1) {
    return (
      <Field id={id} label={label} help={help}>
        <select id={id} name={name} className={SELECT} aria-describedby={`${id}-help`}>
          {choices.map((c) => (
            <option key={c.appId ?? "server"} value={c.appId ?? ""}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  return choices[0]?.appId ? <input type="hidden" name={name} value={choices[0].appId} /> : null;
}
