// How loads classify Postgres errors, shared by the raw and wh loads.
import { ContractViolationError, PermanentError } from "@backcast/connectors-sdk";
import { postgresError } from "@backcast/db";

// Errors that mean the rows themselves are wrong, so a retry can't help: they become
// ContractViolationError, which the runner treats as permanent. A not-null, unique or check
// violation; a value too long, malformed or out of range (22003: too big for its numeric column); a NUL character in text or JSON; a key
// too big for its index. Loads of one connection and stream take turns (see load), so a unique
// violation is a real duplicate, never two runs colliding.
export const ROW_ERRORS = new Set([
  "23502",
  "23505",
  "23514",
  "22001",
  "22007",
  "22008",
  "22P02",
  "22003",
  "22P05",
  "22021",
  "54000",
]);
// The row's connection is gone, or belongs to another workspace: nothing to retry.
export const MISSING_CONNECTION = "23503";
// raise exception in ensure_month_partitions: a date outside 2000 to 13 months ahead.
export const OUT_OF_RANGE = "P0001";

/** Turns a failed wh load into the error the runner should act on, or returns it unchanged. */
export function classifyLoadError(
  e: unknown,
  what: { stream: string; connectionId: string; table: string },
): unknown {
  const pg = postgresError(e);
  if (pg?.code === MISSING_CONNECTION) {
    return new PermanentError(
      `${what.stream}: connection ${what.connectionId} is not in this workspace`,
      { cause: e },
    );
  }
  if (pg?.code && ROW_ERRORS.has(pg.code)) {
    return new ContractViolationError(
      `${what.stream}: mapped rows rejected by ${what.table} (${pg.message})`,
      { cause: e },
    );
  }
  return e;
}
