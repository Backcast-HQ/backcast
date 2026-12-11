// What to tell a person when a provider call fails (ADR 0024). A provider's own error text can
// repeat the key (some print part of it on a 401), so it's never shown or logged: the message is
// chosen from the error's kind and HTTP status alone.
import { RefusedUrlError } from "./egress.ts";

export interface ProviderFailure {
  /** A short, safe sentence for the person. */
  message: string;
  /** The provider's HTTP status, when it answered. */
  status?: number;
  kind: "url" | "key" | "model" | "rate" | "provider" | "unreachable" | "timeout" | "unknown";
}

/** The errors inside `error`: itself, a retry's last error, and its causes. */
function* chain(error: unknown): Generator<unknown> {
  let e: unknown = error;
  for (let depth = 0; e && depth < 8; depth++) {
    yield e;
    const next = e as { lastError?: unknown; cause?: unknown };
    e = next.lastError ?? next.cause;
  }
}

function field<T>(error: unknown, name: string, type: string): T | undefined {
  if (typeof error !== "object" || error === null || !(name in error)) return undefined;
  const value = (error as Record<string, unknown>)[name];
  return typeof value === type ? (value as T) : undefined;
}

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

/** A failed provider call, described safely. */
export function describeProviderError(error: unknown): ProviderFailure {
  for (const e of chain(error)) {
    // Our own refusal: its message was written here and names no secret.
    if (e instanceof RefusedUrlError) return { kind: "url", message: e.message };
  }
  for (const e of chain(error)) {
    const status = field<number>(e, "statusCode", "number");
    if (status !== undefined) {
      const at = { status };
      if (status === 401 || status === 403) {
        return { ...at, kind: "key", message: "The provider refused the key." };
      }
      if (status === 404) {
        return {
          ...at,
          kind: "model",
          message: "The provider doesn't know that model, or the base URL is wrong.",
        };
      }
      if (status === 429) {
        return {
          ...at,
          kind: "rate",
          message:
            "The provider is limiting requests, or the account is out of credit. Try again later.",
        };
      }
      if (status >= 500) {
        return { ...at, kind: "provider", message: "The provider had an error. Try again later." };
      }
      return {
        ...at,
        kind: "provider",
        message: "The provider refused the request. Check the model name and base URL.",
      };
    }
  }
  for (const e of chain(error)) {
    const name = field<string>(e, "name", "string");
    if (name === "TimeoutError" || name === "AbortError") {
      return { kind: "timeout", message: "The provider took too long to answer." };
    }
    const code = field<string>(e, "code", "string");
    if (code && NETWORK_CODES.has(code)) {
      return { kind: "unreachable", message: "Couldn't reach the provider at that address." };
    }
    if (e instanceof TypeError && /fetch failed/i.test(e.message)) {
      return { kind: "unreachable", message: "Couldn't reach the provider at that address." };
    }
  }
  return { kind: "unknown", message: "The call to the provider failed." };
}
