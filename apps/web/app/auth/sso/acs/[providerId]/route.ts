// POST /auth/sso/acs/<provider> on the shared host: what a workspace's identity provider answered
// (ADR 0064). The work, and its checks, are in lib/sso.ts and @backcast/auth, where they're tested.
import { auditLog } from "../../../../../lib/audit.ts";
import { getSystemDb } from "../../../../../lib/db.ts";
import { ssoOn } from "../../../../../lib/sso-on.ts";
import { takeAnswer } from "../../../../../lib/sso.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: RouteContext<"/auth/sso/acs/[providerId]">,
): Promise<Response> {
  if (!ssoOn()) return new Response("Not found", { status: 404 });
  return takeAnswer(request, (await params).providerId, {
    system: getSystemDb(),
    audit: auditLog(),
  });
}
