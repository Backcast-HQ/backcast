// Something about signing in that the page after it says, in a toast: Google was joined to the account,
// or the account was taken over (ADR 0065). It crosses in a cookie for a minute, since the page after
// can be any page, on a workspace's own host too. It holds only which provider and how many: words are
// made here, so whoever sets one can't put any on the page.
import { endedSentence, type SignInChange } from "./email-settings.ts";
import { WAY_NAMES } from "./way-names.ts";
import { workspaceDomain } from "./workspace-hosts.ts";

export const NEWS_COOKIE = "backcast-sign-in-news";

/** The cookie's name, and with workspace subdomains the domain it's shared on, as the sign-in is. */
export function newsCookie(): { name: string; domain?: string } {
  const domain = workspaceDomain()?.domain;
  return domain ? { name: NEWS_COOKIE, domain } : { name: NEWS_COOKIE };
}

type Way = "google" | "microsoft";
type Revoked = NonNullable<SignInChange["revoked"]>;

/** The cookie's value: a provider, and after a takeover what it ended. */
export function newsValue(way: Way, tookOver: Revoked | null): string {
  if (!tookOver) return way;
  const { apiKeys, shareLinks, invitations } = tookOver;
  return [way, apiKeys, shareLinks, invitations].join(".");
}

const VALUE = /^(google|microsoft)(?:\.(\d{1,6})\.(\d{1,6})\.(\d{1,6}))?$/;

/** What to say for a cookie's value, or null for one that isn't ours. */
export function newsMessage(value: string | undefined): string | null {
  const [, way, ...counts] = VALUE.exec(value ?? "") ?? [];
  if (!way) return null;
  const name = WAY_NAMES[way as Way];
  if (counts[0] === undefined) return `You can sign in with ${name} from now on.`;
  const [apiKeys = 0, shareLinks = 0, invitations = 0] = counts.map(Number);
  const ended = endedSentence({ apiKeys, shareLinks, invitations });
  return [`This account is yours. Sign in with ${name} from now on.`, ended]
    .filter(Boolean)
    .join(" ");
}
