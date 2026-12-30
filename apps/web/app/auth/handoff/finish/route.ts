// POST /auth/handoff/finish: starts the session a one-use token is for, on a custom domain (ADR 0063)
// or, from an identity provider (ADR 0064), on the shared host and the workspace's own. The work, and
// its checks, are in lib/handoff.ts, where they're tested.
import { getAuth, ssoAccountAllowed } from "../../../../lib/auth.ts";
import { auditLog } from "../../../../lib/audit.ts";
import { getSystemDb } from "../../../../lib/db.ts";
import { finishHandoff } from "../../../../lib/handoff.ts";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  const { headers } = request;
  return finishHandoff(request, {
    system: getSystemDb(),
    audit: auditLog(),
    sso: {
      newAccount: ssoAccountAllowed,
      signedIn: async () => {
        const session = await getAuth().api.getSession({ headers });
        if (!session) return null;
        // One someone else started as them (Better Auth's impersonation) proves nothing of theirs.
        const { impersonatedBy } = session.session as { impersonatedBy?: unknown };
        const { id: sessionId } = session.session;
        return { userId: session.user.id, own: !impersonatedBy, sessionId };
      },
      signOut: async () => {
        const out = await getAuth().api.signOut({ headers, asResponse: true });
        return out.headers.getSetCookie();
      },
    },
  });
}
