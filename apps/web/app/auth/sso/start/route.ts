// GET /auth/sso/start on the shared host: off to a workspace's identity provider, and back after to
// `next` on the host the person was on (ADR 0064).
import { NextResponse, type NextRequest } from "next/server";
import { getSystemDb } from "../../../../lib/db.ts";
import { SLUG_PATTERN } from "../../../../lib/tenancy-names.ts";
import { SSO_NEEDED_PATH, ssoOn } from "../../../../lib/sso-on.ts";
import { publicUrl } from "../../../../lib/workspace-hosts.ts";
import { holdState } from "../../../../lib/sso-state.ts";
import { askProvider } from "../../../../lib/sso.ts";
import { currentUser } from "../../../../lib/session.ts";

export const dynamic = "force-dynamic";

const notFound = () => new NextResponse("Not found", { status: 404 });

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const slug = query.get("workspace") ?? "";
  if (!ssoOn() || !SLUG_PATTERN.test(slug)) return notFound();
  const system = getSystemDb();
  const workspaceId = await system.workspaceIdBySlug(slug);
  const user = await currentUser();
  // The same for a workspace that isn't there and one with no provider.
  const provider = workspaceId && (await system.sso.forMember(workspaceId, user?.email ?? ""));
  // Required, and not there: only an owner can put that right.
  if (!provider)
    return user ? NextResponse.redirect(publicUrl(SSO_NEEDED_PATH, request.url)) : notFound();
  const back = { host: query.get("host"), next: query.get("next") };
  const res = NextResponse.redirect(await askProvider(provider, await holdState(), back, system));
  res.headers.set("cache-control", "no-store");
  return res;
}
