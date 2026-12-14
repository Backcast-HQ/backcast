// /mcp: the MCP server (ADR 0021), authenticated by an API key like /v1/query. The work is in
// lib/mcp, where it's tested.
import { createLogger } from "@backcast/core";
import { after } from "next/server";
import { getDb, getSystemDb } from "../../lib/db.ts";
import { handleMcp } from "../../lib/mcp/handler.ts";
import { fail } from "../../lib/query-api.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const log = createLogger({ level: "info" }).child({ route: "/mcp" });

// Logged and sent to Sentry (when SENTRY_DSN is set), never with the body or the key.
function report(error: unknown): void {
  // The logger redacts anything that looks like a credential.
  log.error("mcp failed", {
    error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  });
  if (!process.env.SENTRY_DSN) return;
  void import("@sentry/node").then((Sentry) =>
    Sentry.captureException(error, { extra: { path: "/mcp" } }),
  );
}

function serve(request: Request): Promise<Response> {
  let deps;
  try {
    deps = { db: getDb(), system: getSystemDb(), report, defer: after };
  } catch (error) {
    // Missing DATABASE_URL or DATABASE_SYSTEM_URL: still an ApiError, never Next's error page.
    report(error);
    return Promise.resolve(fail(500, "internal", "Something went wrong. Try again."));
  }
  return handleMcp(request, deps);
}

export const POST = serve;
// 2025-era session operations. The server is stateless, so once the key checks out the SDK answers
// them 405.
export const GET = serve;
export const DELETE = serve;
