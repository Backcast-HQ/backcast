import { Alert, Button, Field, Input, Select } from "@backcast/ui";
import type { AmazonRegion, OAuthFamily } from "../lib/oauth.ts";
import type { SignInChoice, SignInOptions } from "../lib/sign-in-apps.ts";
import { OAUTH_OUTCOMES, signInNote } from "../lib/oauth-copy.ts";
import { ownValue } from "../lib/own-value.ts";

const FAMILY_NAMES: Record<OAuthFamily, string> = {
  google: "Google",
  meta: "Meta",
  shopify: "Shopify",
  tiktok: "TikTok",
  "tiktok-account": "TikTok",
  microsoft: "Microsoft",
  linkedin: "LinkedIn",
  pinterest: "Pinterest",
  snapchat: "Snapchat",
  reddit: "Reddit",
  amazon: "Amazon",
  criteo: "Criteo",
  adroll: "AdRoll",
  klaviyo: "Klaviyo",
};

/** Login with Amazon's regions, as Amazon names them, North America first (the default). */
const AMAZON_REGION_NAMES: Record<AmazonRegion, string> = {
  NA: "North America",
  EU: "Europe",
  FE: "Far East",
};

/**
 * Sign in with the platform, through one of the workspace's apps (or the server's Google client).
 * A plain GET form to the start route, so it works without JavaScript; Shopify asks which shop
 * first. With more than one app the person picks which to sign in through.
 */
export function OAuthSignIn({
  provider,
  family,
  slug,
  brandId,
  outcome,
  choices,
  shop,
}: {
  choices: SignInOptions;
  provider: string;
  family: OAuthFamily;
  slug: string;
  /** The brand being connected; absent on Integrations, which adds a workspace login. */
  brandId?: string | undefined;
  outcome: string | undefined;
  /** A shop domain already known, so reconnecting doesn't ask for it again. */
  shop?: string | undefined;
}) {
  const message = ownValue(OAUTH_OUTCOMES, outcome);
  return (
    <form method="get" action={`/api/connect/start/${provider}`} className="flex flex-col gap-3">
      {message ? (
        <Alert tone="warning" role="status">
          {message}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      {brandId === undefined ? null : <input type="hidden" name="brandId" value={brandId} />}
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
      {family === "shopify" ? (
        <Field id="oauth-shop" label="Shop domain" help="Such as example.myshopify.com">
          <Input
            id="oauth-shop"
            name="shop"
            required
            defaultValue={shop}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="oauth-shop-help"
          />
        </Field>
      ) : null}
      {family === "amazon" ? (
        <Field
          id="oauth-region"
          label="Region"
          help="Where the advertising accounts are. Amazon signs you in, and keeps the login, per region."
        >
          <Select id="oauth-region" name="region" aria-describedby="oauth-region-help">
            {Object.entries(AMAZON_REGION_NAMES).map(([r, name]) => (
              <option key={r} value={r}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Button type="submit" className="sm:self-start">
        Sign in with {FAMILY_NAMES[family]}
      </Button>
      <p className="text-xs text-muted">{signInNote(provider)}</p>
    </form>
  );
}

/** A picker when there's a choice to make; with one choice, a hidden field. Also "Connect Google"'s. */
export function Picker({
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
        <Select id={id} name={name} aria-describedby={`${id}-help`}>
          {choices.map((c) => (
            <option key={c.appId ?? "server"} value={c.appId ?? ""}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  return choices[0]?.appId ? <input type="hidden" name={name} value={choices[0].appId} /> : null;
}
