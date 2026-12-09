import { redact } from "./redact.ts";

// Error reporting is off unless SENTRY_DSN is set, and nothing is sent anywhere by default. These
// helpers carry no Sentry dependency: apps pass the options to their own Sentry.init.

type Json = Record<string, unknown>;

/**
 * Makes an error event safe to send: credentials are scrubbed from every field (request headers,
 * cookies, URLs, extra data, breadcrumbs, exception messages), and the user is reduced to an id.
 */
export function scrubErrorEvent<T extends object>(event: T): T {
  const out = redact(event) as Json;
  const user = out.user as Json | undefined;
  if (user && typeof user === "object") {
    out.user = typeof user.id === "string" || typeof user.id === "number" ? { id: user.id } : {};
  }
  return out as T;
}

export interface ErrorReportingOptions {
  dsn: string;
  environment: string;
  release?: string;
  sendDefaultPii: false;
  tracesSampleRate: 0;
  /** Errors only: no span tracing, so skip the diagnostics-channel injection it needs. */
  enableRuntimeChannelInjection: false;
  beforeSend: <T extends object>(event: T) => T;
  beforeBreadcrumb: <T extends object>(breadcrumb: T) => T;
}

/** Options for Sentry.init, or undefined when SENTRY_DSN isn't set. */
export function errorReportingOptions(
  env: NodeJS.ProcessEnv = process.env,
): ErrorReportingOptions | undefined {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return undefined;
  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || "production",
    ...(env.BACKCAST_VERSION ? { release: `backcast@${env.BACKCAST_VERSION}` } : {}),
    sendDefaultPii: false,
    tracesSampleRate: 0,
    enableRuntimeChannelInjection: false,
    beforeSend: scrubErrorEvent,
    beforeBreadcrumb: (breadcrumb) => redact(breadcrumb) as typeof breadcrumb,
  };
}
