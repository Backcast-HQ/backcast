// POST /v1/query (ADR 0009): an API key in, the semantic layer's answer out. Every failure is an
// ApiError with a stable code. A key scoped to one brand can only name that brand.
import { QueryRequest, type ApiError, type QueryResponse } from "@backcast/core";
import {
  recordQuery,
  type ApiKeyIdentity,
  type Connection,
  type QueryLogEntry,
  type SystemDatabase,
} from "@backcast/db";
import { QueryError, runQuery } from "@backcast/semantic";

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

export async function handleQuery(request: Request, deps: QueryApiDeps): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  // Timed from the start, so a slow key check shows in the log too.
  const started = performance.now();
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return unauthorized();
  let key;
  try {
    key = await deps.system.authenticateApiKey(match[1] as string);
  } catch (error) {
    deps.report?.(error);
    return fail(500, "internal", "Something went wrong. Try again.");
  }
  if (!key) return unauthorized();

  const { response, logged } = await answer(request, deps, key);
  const entry: QueryLogEntry = {
    keyId: key.keyId,
    brandId: null,
    metrics: [],
    options: [],
    granularity: null,
    days: null,
    rowCount: null,
    errorCode: null,
    ...logged,
    status: response.status,
    durationMs: performance.now() - started,
  };
  // The log is written after the answer goes out, so it never delays or changes it; a failed
  // write is reported.
  const write = () =>
    deps.db.tenant
      .withWorkspace(key.workspaceId, (tx) => recordQuery(tx, key.workspaceId, entry))
      .catch((error: unknown) => deps.report?.(error));
  if (deps.defer) deps.defer(write);
  else void write();
  return response;
}

/** What a log row says about one query: field names and sizes, never values. */
type Logged = Partial<Omit<QueryLogEntry, "keyId" | "status" | "durationMs">>;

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
  const q = parsed.data;
  const logged: Logged = {
    brandId: q.brand_id.toLowerCase(),
    metrics: q.metrics,
    options: OPTIONAL_FIELDS.filter((f) => q[f] !== undefined),
    granularity: q.granularity,
    days: Math.round((Date.parse(q.to) - Date.parse(q.from)) / 86_400_000) + 1,
  };
  // Ids compare case-blind: the schema accepts either case, Postgres returns lowercase.
  if (key.brandId !== null && key.brandId.toLowerCase() !== q.brand_id.toLowerCase()) {
    return failed(
      fail(403, "forbidden", "This key can only query its own brand."),
      "forbidden",
      logged,
    );
  }

  try {
    const now = deps.now?.();
    const result: QueryResponse = await deps.db.tenant.withWorkspace(key.workspaceId, (tx) =>
      // The key decides which targets the answer may carry: never more than it was made for, and
      // never internal ones for a key scoped to one brand, whatever its row says.
      runQuery(tx, q, {
        ...(now ? { now } : {}),
        reader: key.brandId === null ? key.targetVisibility : "shared",
      }),
    );
    return {
      response: Response.json(result, { headers: NO_STORE }),
      logged: { ...logged, rowCount: result.rows.length },
    };
  } catch (error) {
    if (error instanceof QueryError) {
      return error.reason === "not_found"
        ? failed(fail(404, "not_found", "No such brand for this key."), "not_found", logged)
        : failed(fail(400, "invalid_request", error.message), "invalid_request", logged);
    }
    deps.report?.(error);
    return failed(fail(500, "internal", "Something went wrong. Try again."), "internal", logged);
  }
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
