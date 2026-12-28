// GET /auth/start on the shared host: hands a sign-in there over to a workspace's custom domain (ADR
// 0063), or to its own host after an identity provider made it (ADR 0064). The work, and its checks,
// are in lib/handoff.ts, where they're tested.
import { notFound } from "next/navigation";
import { customHosts } from "../../../lib/custom-host.ts";
import { getSystemDb } from "../../../lib/db.ts";
import { startHandoff } from "../../../lib/handoff.ts";
import { currentOperateAs } from "../../../lib/operate-as.ts";
import { sharedSignIn } from "../../../lib/session.ts";
import { ssoOn } from "../../../lib/sso-on.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!customHosts() && !ssoOn()) notFound();
  return startHandoff(request, {
    system: getSystemDb(),
    signIn: async (workspaceId) => {
      // Staff viewing as someone (ADR 0030) hand nothing on.
      if (await currentOperateAs()) return null;
      const found = await sharedSignIn(request.headers, workspaceId);
      return found && { userId: found.userId, ...found.source };
    },
  });
}
