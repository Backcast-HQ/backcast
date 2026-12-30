// GET /api/signed-in on the shared host: who is signed in, for the pages a host serves there itself
// (ADR 0017, ADR 0064). Better Auth's get-session knows only full sign-ins; this one also knows
// someone an identity provider signed in to one workspace, and says which. A contract with hosts.
import { hostSignIn } from "../../../lib/session.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return Response.json(await hostSignIn(request.headers), {
    headers: { "cache-control": "private, no-store" },
  });
}
