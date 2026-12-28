// The cookie a session held to one workspace lives in (ADR 0063). No server-only import: proxy.ts
// reads this too.
import { secureCookie } from "./operate-as-cookie.ts";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The cookie's name. Over https it has the __Host- prefix, so no other host under the same domain
 * can set or overwrite it: a custom domain's siblings are someone else's sites. Only this one name
 * is read.
 */
export function workspaceSessionCookieName(env: Env = process.env): string {
  return secureCookie(env) ? "__Host-backcast-workspace" : "backcast-workspace";
}
