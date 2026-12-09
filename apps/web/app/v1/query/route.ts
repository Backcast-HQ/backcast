// POST /v1/query (ADR 0009), authenticated by an API key rather than a session. The work is in
// lib/query-api.ts, where it's tested.
import { createLogger } from "@backcast/core";
import { after } from "next/server";
import { getDb, getSystemDb } from "../../../lib/db.ts";
import { fail, handleQuery } from "../../../lib/query-api.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const log = createLogger({ level: "info" }).child({ route: "/v1/query" });

// handleQuery answers unexpected errors with a plain 500, so Next never sees them: they're
// logged and sent to Sentry (when SENTRY_DSN is set) here, never with the body or the key.
function report(error: unknown): void {
  // The logger redacts anything that looks like a credential.
  log.error("query failed", {
    error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  });
  if (!process.env.SENTRY_DSN) return;
  void import("@sentry/node").then((Sentry) =>
    Sentry.captureException(error, { extra: { method: "POST", path: "/v1/query" } }),
  );
}

export function POST(request: Request): Promise<Response> {
  let deps;
  try {
    deps = { db: getDb(), system: getSystemDb(), report, defer: after };
  } catch (error) {
    // Missing DATABASE_URL or DATABASE_SYSTEM_URL: still an ApiError, never Next's error page.
    report(error);
    return Promise.resolve(fail(500, "internal", "Something went wrong. Try again."));
  }
  return handleQuery(request, deps);
}
