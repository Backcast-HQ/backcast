// POST /operate-as/<token>/start: opens a session's one-use link (ADR 0030). The work, and its
// checks, are in lib/operate-as-link.ts, where they're tested.
import { getSystemDb } from "../../../../../lib/db.ts";
import { announceEnd } from "../../../../../lib/operate-as.ts";
import { openOperateAsLink } from "../../../../../lib/operate-as-link.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: RouteContext<"/operate-as/[token]/start">,
): Promise<Response> {
  const { token } = await params;
  const system = getSystemDb();
  return openOperateAsLink(request, token, {
    system,
    announceEnd: (sessionId) => announceEnd(system, sessionId),
  });
}
