// Whether a workspace keeps an audit log (ADR 0061), and what a transaction needs to write to it.
// No server-only import: instrumentation.ts reaches it at startup, outside any request.
import { auditGate, type AuditGate } from "@backcast/db";
import { askAuditLog } from "@backcast/plugin-api";
import { getDb } from "./db.ts";
import { hostServices } from "./plugins.ts";

let gate: AuditGate | undefined;

/** The process's audit gate, made once. With no host's auditLog, every log is off. */
export function auditLog(): AuditGate {
  if (gate) return gate;
  const hook = hostServices().auditLog;
  gate = auditGate({
    ask: hook ? (workspace) => askAuditLog(hook, workspace) : undefined,
    // The error's class only: a host's own message may name what a log shouldn't.
    onError: (error) =>
      console.error(
        "The host's auditLog service failed:",
        error instanceof Error ? error.name : "unknown",
      ),
    tenant: () => getDb().tenant,
  });
  return gate;
}
