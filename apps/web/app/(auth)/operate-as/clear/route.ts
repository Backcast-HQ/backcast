// GET (or POST) /operate-as/clear (ADR 0030): where a request goes with a session's cookie whose
// session is over (currentUser sends it here). Clears the cookie and says the session ended. A
// session that's still open is left alone, so a link to here can't end one.
import { cookies, headers } from "next/headers";
import { getSystemDb } from "../../../../lib/db.ts";
import { operateAsCookieName, secureCookie } from "../../../../lib/operate-as-cookie.ts";
import { announceEnd, lookupOperateAs } from "../../../../lib/operate-as-service.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const seeOther = (location: string, cookie?: string) => {
  const headers = new Headers({ location, "cache-control": "no-store" });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
};

export async function GET(): Promise<Response> {
  const name = operateAsCookieName();
  const jar = await cookies();
  if (!jar.has(name)) return seeOther("/");
  // An empty cookie is cleared too, or currentUser would send it back here forever.
  const token = jar.get(name)?.value ?? "";
  if (token) {
    const system = getSystemDb();
    if (await lookupOperateAs(system, token, (await headers()).get("host"))) return seeOther("/");
    // Over but perhaps not yet recorded: recorded now (as expired, when it ran out).
    const ended = await system.operateAs.endByToken(token, "ended");
    if (ended) await announceEnd(system, ended.sessionId);
  }
  const secure = secureCookie() ? "; Secure" : "";
  return seeOther(
    "/operate-as/ended",
    `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
  );
}

// A route handler that found the cookie over redirects with 307, keeping a POST a POST: answer it
// the same way, and the 303 turns it into a GET of the ended page.
export const POST = GET;
