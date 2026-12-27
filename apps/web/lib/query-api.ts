// POST /v1/query (ADR 0009): an API key in, the semantic layer's answer out. Every failure is an
// ApiError with a stable code. A key scoped to one brand can only name that brand.
import { QueryRequest, type ApiError, type QueryResponse } from "@backcast/core";
import {
  NotAMemberError,
  recordQuery,
  type ApiKeyIdentity,
  type Connection,
  type QueryLogEntry,
  type SystemDatabase,
} from "@backcast/db";
import { QueryError, runQuery } from "@backcast/semantic";
import { providerSetup } from "./connectors.ts";
import { asReader, type ToolReader } from "./mcp/tools.ts";

export interface QueryApiDeps {
  db: Connection;
  system: Pick<SystemDatabase, "authenticateApiKey">;
  /** The current time, for tests. */
  now?: () => Date;
  /** Where unexpected errors go. Never given the request body or the key. */
  report?: (error: unknown) => void;
  /**
   * Runs work after the answer is sent, such as writing the query log: Next's `after` in the
   * route. Default: started now and not awaited.
   */
  defer?: (task: () => Promise<void>) => void;
}

/** The largest request body read, in bytes. A query is a few hundred. */
export const MAX_BODY_BYTES = 16_384;

const NO_STORE = { "cache-control": "no-store" };

export function fail(
  status: number,
  code: ApiError["error"]["code"],
  message: string,
  extra: { issues?: { path: string; message: string }[]; headers?: Record<string, string> } = {},
): Response {
  const body: ApiError = {
    error: { code, message, ...(extra.issues ? { issues: extra.issues } : {}) },
  };
  return Response.json(body, { status, headers: { ...NO_STORE, ...extra.headers } });
}

const unauthorized = () =>
  fail(401, "unauthorized", "Send a valid API key as `Authorization: Bearer <key>`.", {
    headers: { "www-authenticate": 'Bearer realm="backcast"' },
  });

/**
 * The key a request carries as `Authorization: Bearer`, or the response that turns it away: 401
 * for a missing, unknown or revoked key, 500 if the check itself failed.
 */
export async function authenticate(
  request: Request,
  deps: Pick<QueryApiDeps, "system" | "report">,
): Promise<ApiKeyIdentity | Response> {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return unauthorized();
  let key;
  try {
    key = await deps.system.authenticateApiKey(match[1] as string);
  } catch (error) {
    deps.report?.(error);
    return fail(500, "internal", "Something went wrong. Try again.");
  }
  return key ?? unauthorized();
}

export async function handleQuery(request: Request, deps: QueryApiDeps): Promise<Response> {
  // Timed from the start, so a slow key check shows in the log too.
  const started = performance.now();
  const key = await authenticate(request, deps);
  if (key instanceof Response) return key;

  const { response, logged } = await answer(request, deps, key);
  logQuery(deps, key, logEntry(key, logged, response.status, performance.now() - started));
  return response;
}

/** What a log row says about one query: field names and sizes, never values. */
export type Logged = Partial<Omit<QueryLogEntry, "keyId" | "status" | "durationMs">>;

const failed = (response: Response, errorCode: ApiError["error"]["code"], logged: Logged = {}) => ({
  response,
  logged: { ...logged, errorCode },
});

async function answer(
  request: Request,
  deps: QueryApiDeps,
  key: ApiKeyIdentity,
): Promise<{ response: Response; logged: Logged }> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    return failed(
      fail(415, "unsupported_media_type", "Send the query as application/json."),
      "unsupported_media_type",
    );
  }
  let text: string | null;
  try {
    text = await readCapped(request);
  } catch {
    // The brand went away or the stream broke mid-upload.
    return failed(fail(400, "invalid_request", "The body couldn't be read."), "invalid_request");
  }
  if (text === null) {
    return failed(
      fail(413, "payload_too_large", `A query is at most ${MAX_BODY_BYTES} bytes.`),
      "payload_too_large",
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return failed(fail(400, "invalid_request", "The body isn't valid JSON."), "invalid_request");
  }
  const parsed = QueryRequest.safeParse(json);
  if (!parsed.success) {
    return failed(
      fail(400, "invalid_request", "The query doesn't match the schema.", {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.map(String).join("."),
          message: i.message,
        })),
      }),
      "invalid_request",
    );
  }
  const { outcome, logged } = await queryForKey(deps, key, parsed.data);
  if (outcome.ok) {
    return { response: Response.json(outcome.result, { headers: NO_STORE }), logged };
  }
  const { code, message, sources } = outcome.error.error;
  if (sources) {
    const body: ApiError = { error: { code, message, sources } };
    return { response: Response.json(body, { status: STATUS[code], headers: NO_STORE }), logged };
  }
  return { response: fail(STATUS[code], code, message), logged };
}

/** The HTTP status each error code answers with. */
export const STATUS: Record<ApiError["error"]["code"], number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  payload_too_large: 413,
  unsupported_media_type: 415,
  internal: 500,
  source_required: 400,
};

/** Which targets a key may read: never internal ones for a key scoped to one brand. */
export function readerOf(key: ApiKeyIdentity): "internal" | "shared" {
  return key.brandId === null ? key.targetVisibility : "shared";
}

/** What a key reads, as the read tools take it (ADR 0021). */
export function keyReader(key: ApiKeyIdentity): ToolReader {
  return {
    workspaceId: key.workspaceId,
    memberId: null,
    brandId: key.brandId,
    targets: readerOf(key),
  };
}

export type QueryOutcome = { ok: true; result: QueryResponse } | { ok: false; error: ApiError };

const apiError = (code: ApiError["error"]["code"], message: string): ApiError => ({
  error: { code, message },
});

/**
 * A parsed query, answered for a key: its scope checked, then the semantic layer's answer. The one
 * path `/v1/query` and the MCP server's query_metrics share, so they can't disagree. Never throws:
 * an unexpected error is reported and answered `internal`.
 */
export function queryForKey(
  deps: Pick<QueryApiDeps, "db" | "now" | "report">,
  key: ApiKeyIdentity,
  q: QueryRequest,
): Promise<{ outcome: QueryOutcome; logged: Logged }> {
  return queryAs(deps, keyReader(key), q);
}

/**
 * A parsed query, answered for any reader: an API key's (queryForKey) or a person's in the
 * assistant (ADR 0024). The scope check and the semantic layer's answer, never the log.
 */
export async function queryAs(
  deps: Pick<QueryApiDeps, "db" | "now" | "report">,
  reader: ToolReader,
  q: QueryRequest,
): Promise<{ outcome: QueryOutcome; logged: Logged }> {
  const logged: Logged = {
    brandId: q.brand_id.toLowerCase(),
    metrics: q.metrics,
    options: OPTIONAL_FIELDS.filter((f) => q[f] !== undefined),
    granularity: q.granularity,
    days: Math.round((Date.parse(q.to) - Date.parse(q.from)) / 86_400_000) + 1,
  };
  const failure = (
    code: ApiError["error"]["code"],
    message: string,
    sources?: Record<string, string[]>,
  ) => ({
    outcome: {
      ok: false as const,
      error: sources ? { error: { code, message, sources } } : apiError(code, message),
    },
    logged: { ...logged, errorCode: code },
  });
  // Ids compare case-blind: the schema accepts either case, Postgres returns lowercase.
  if (reader.brandId !== null && reader.brandId.toLowerCase() !== q.brand_id.toLowerCase()) {
    return failure("forbidden", "This key can only query its own brand.");
  }

  try {
    const now = deps.now?.();
    const result: QueryResponse = await asReader(deps.db, reader, (tx) =>
      // The reader decides which targets the answer may carry: for a key, never more than it was
      // made for, and never internal ones for a key scoped to one brand, whatever its row says.
      runQuery(tx, q, {
        ...(now ? { now } : {}),
        reader: reader.targets,
        // Each source by its connector's name in meta.sources (ADR 0042).
        sourceName: (provider) => providerSetup(provider)?.name,
      }),
    );
    return { outcome: { ok: true, result }, logged: { ...logged, rowCount: result.rows.length } };
  } catch (error) {
    // A person who left while the assistant was answering them: as for a brand they can't open.
    if (error instanceof NotAMemberError)
      return failure("not_found", "No such brand for this key.");
    if (error instanceof QueryError) {
      if (error.reason === "not_found") return failure("not_found", "No such brand for this key.");
      // A bare key (ADR 0042): refused, with the sourced keys the brand has for it.
      if (error.reason === "source_required") {
        return failure("source_required", error.message, error.sources ?? {});
      }
      return failure("invalid_request", error.message);
    }
    deps.report?.(error);
    return failure("internal", "Something went wrong. Try again.");
  }
}

/** Writes a query's log row after the answer, never delaying or changing it. */
export function logQuery(
  deps: Pick<QueryApiDeps, "db" | "report" | "defer">,
  key: ApiKeyIdentity,
  entry: QueryLogEntry,
): void {
  // A failed write is reported.
  const write = () =>
    deps.db.tenant
      .withWorkspace(key.workspaceId, (tx) => recordQuery(tx, key.workspaceId, entry))
      .catch((error: unknown) => deps.report?.(error));
  if (deps.defer) deps.defer(write);
  else void write();
}

/** A log row from what a query logged, its status and its time. */
export function logEntry(
  key: ApiKeyIdentity,
  logged: Logged,
  status: number,
  durationMs: number,
): QueryLogEntry {
  return {
    keyId: key.keyId,
    brandId: null,
    metrics: [],
    options: [],
    granularity: null,
    days: null,
    rowCount: null,
    errorCode: null,
    ...logged,
    status,
    durationMs,
  };
}

/** The request's optional fields, logged by name when set. */
const OPTIONAL_FIELDS = [
  "revenue_scope",
  "revenue_basis",
  "compare",
  "targets",
  "group_by",
  "filter",
] as const;

/** The body as text, or null once it passes MAX_BODY_BYTES. */
async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
