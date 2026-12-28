// POST /auth/handoff/finish on a custom domain: starts the session its one-use token is for (ADR
// 0063). The work, and its checks, are in lib/handoff.ts, where they're tested.
import { auditLog } from "../../../../lib/audit.ts";
import { getSystemDb } from "../../../../lib/db.ts";
import { finishHandoff } from "../../../../lib/handoff.ts";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return finishHandoff(request, { system: getSystemDb(), audit: auditLog() });
}
