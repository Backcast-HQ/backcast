/**
 * Errors a connector throws so the runner knows what to do next. Anything else thrown is treated as
 * transient. Messages must never include credentials.
 */
export class ConnectorError extends Error {
  override readonly name: string = "ConnectorError";
}

/** The platform said slow down. Retried after `retryAfterSeconds` if given, else with backoff. */
export class RateLimitedError extends ConnectorError {
  override readonly name: string = "RateLimitedError";
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/**
 * Whose quota ran out: the login's (Meta's per-user-token limits), so another login may still
 * have budget, or the account's (GA4's property tokens, Google Ads' developer token), so no other
 * login would help (ADR 0010).
 */
export type QuotaScope = "login" | "account";

/**
 * A quota that won't refill within this run, such as GA4's daily property tokens. Not retried and
 * not a reauth. A login's quota moves the sync on to the connection's next login; an account's
 * marks the stream, and the dispatcher tries again after `resetsAt`.
 */
export class QuotaExhaustedError extends ConnectorError {
  override readonly name: string = "QuotaExhaustedError";
  constructor(
    message: string,
    /** ISO instant the platform says the quota refills, if it says. */
    readonly resetsAt?: string,
    readonly scope: QuotaScope = "account",
  ) {
    super(message);
  }
}

/** A timeout, 5xx or dropped connection. Retried with backoff. */
export class TransientError extends ConnectorError {
  override readonly name: string = "TransientError";
}

/**
 * The login itself no longer works: its grant expired or was revoked, or it lacks a scope it
 * needs for everything. Not retried: a person must reconnect it, and every connection using the
 * login waits until they do (ADR 0010). Never throw this for one account the login can't reach;
 * that is `AccessDeniedError`, or one client's permission change would stop every client.
 */
export class ReauthRequiredError extends ConnectorError {
  override readonly name: string = "ReauthRequiredError";
}

/**
 * The login works, but not for this account: the account was removed from it, or its access was
 * narrowed (Google's USER_PERMISSION_DENIED for one customer, a Meta ad account the user lost).
 * Not retried in this run: the sync moves on to the connection's next login, if it has one. The
 * core decides when this login is tried for the account again (ADR 0010): the stream's failure
 * backoff today, the link's own backoff once logins land.
 */
export class AccessDeniedError extends ConnectorError {
  override readonly name: string = "AccessDeniedError";
}

/** Bad configuration, a deleted account or an API change. Not retried; the stream is marked failing. */
export class PermanentError extends ConnectorError {
  override readonly name: string = "PermanentError";
}

export interface RetryDecision {
  retry: boolean;
  /** Milliseconds to wait before the next attempt, when retrying. */
  delayMs: number;
  /** What the stream's status becomes if this is the final outcome. */
  status: "failing" | "reauth_required" | "quota_exhausted";
  /** When the next run should start, if the platform said (an exhausted quota's reset). */
  notBefore?: string;
}

export const MAX_ATTEMPTS = 5;

/**
 * Stop starting work on a shared budget at this usage. Meta blocks the whole app for up to an hour
 * at 100%, so stopping at 85% never hits the block.
 */
export const USAGE_CEILING_PERCENT = 85;
const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 5 * 60_000;

/**
 * Retry rules for every connector: up to MAX_ATTEMPTS for rate limits and transient errors, with
 * exponential backoff and full jitter (or the platform's Retry-After); never for reauth or
 * permanent errors. `attempt` is 1 for the first failure. `random` is injectable for tests.
 */
export function retryDecision(
  error: unknown,
  attempt: number,
  random = Math.random,
): RetryDecision {
  if (error instanceof ReauthRequiredError)
    return { retry: false, delayMs: 0, status: "reauth_required" };
  if (error instanceof PermanentError || error instanceof AccessDeniedError) {
    return { retry: false, delayMs: 0, status: "failing" };
  }
  if (error instanceof QuotaExhaustedError) {
    const decision: RetryDecision = { retry: false, delayMs: 0, status: "quota_exhausted" };
    if (error.resetsAt !== undefined && isInstant(error.resetsAt))
      decision.notBefore = error.resetsAt;
    return decision;
  }
  if (attempt >= MAX_ATTEMPTS) return { retry: false, delayMs: 0, status: "failing" };

  if (error instanceof RateLimitedError && error.retryAfterSeconds !== undefined) {
    return {
      retry: true,
      delayMs: Math.min(error.retryAfterSeconds * 1000, MAX_DELAY_MS),
      status: "failing",
    };
  }
  const ceiling = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
  return { retry: true, delayMs: Math.round(random() * ceiling), status: "failing" };
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** True for an ISO 8601 instant with a zone, such as `2026-12-08T08:00:00Z`. */
export function isInstant(value: string): boolean {
  return INSTANT.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * Throws if a usage report is malformed: a percent that isn't a number from 0 to 100, or a reset
 * time that isn't an ISO instant. Contexts call this before acting on a report, so a missing
 * header parsed to NaN can't silently lift the ceiling.
 */
export function assertUsageReport(report: {
  scope: string;
  usedPercent: number;
  resetsAt?: string;
}): void {
  if (!Number.isFinite(report.usedPercent) || report.usedPercent < 0 || report.usedPercent > 100) {
    throw new ConnectorError(`usedPercent must be 0 to 100, got ${report.usedPercent}`);
  }
  if (report.resetsAt !== undefined && !isInstant(report.resetsAt)) {
    throw new ConnectorError(`resetsAt must be an ISO instant, got "${report.resetsAt}"`);
  }
}
