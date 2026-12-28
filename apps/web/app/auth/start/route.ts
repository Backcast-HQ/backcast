// GET /auth/start on the shared host: hands a sign-in there over to a workspace's custom domain (ADR
// 0063). The work, and its checks, are in lib/handoff.ts, where they're tested.
import { notFound } from "next/navigation";
import { getAuth } from "../../../lib/auth.ts";
import { customHosts } from "../../../lib/custom-host.ts";
import { getSystemDb } from "../../../lib/db.ts";
import { startHandoff } from "../../../lib/handoff.ts";
import { currentOperateAs } from "../../../lib/operate-as.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!customHosts()) notFound();
  return startHandoff(request, {
    system: getSystemDb(),
    signIn: async () => {
      if (await currentOperateAs()) return null;
      const session = await getAuth().api.getSession({ headers: request.headers });
      if (!session || (session.session as { impersonatedBy?: unknown }).impersonatedBy) return null;
      return { userId: session.user.id, signInId: session.session.id };
    },
  });
}
