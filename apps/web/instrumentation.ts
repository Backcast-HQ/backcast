import type { Instrumentation } from "next";

// Server-side error reporting, only when SENTRY_DSN is set. Events are scrubbed of credentials
// before they leave (see @backcast/core errorReportingOptions).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { errorReportingOptions } = await import("@backcast/core");
  const options = errorReportingOptions();
  if (!options) return;
  const Sentry = await import("@sentry/node");
  Sentry.init(options);
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.SENTRY_DSN) return;
  const Sentry = await import("@sentry/node");
  Sentry.captureException(error, {
    // Path and method only: headers can carry cookies and tokens.
    extra: { method: request.method, path: request.path.split("?")[0], ...context },
  });
};
