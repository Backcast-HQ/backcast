// Connecting an HTTP request (ADR 0027), on the server only. A login is named secrets and the one
// origin they go to, typed into a form whose secrets are never echoed back; the request is built in
// the wizard, tried with a test request through the connector's own read code and the same guard
// a sync uses, mapped, then saved as the connection's config. Secrets never leave the server: the
// wizard learns only their names, and every test result has passed the connector's redactor.
import {
  credentials as loginSchema,
  config as configSchema,
  REQUEST_DEFAULTS,
  requestConfig,
  requestId,
  requestName,
  secretNames,
  secretsReferenced,
  testRequest,
  type Config,
  type Credentials,
  type FieldColumn,
  type RequestConfig,
  type TestMapping,
  type TestResult,
} from "@backcast/connector-http";
import { normalizeHeader } from "@backcast/connector-csv";
import {
  AccessDeniedError,
  isTimeZone,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import type { RateLimiter } from "@backcast/db";
import { mappings } from "@backcast/warehouse";
import { z } from "zod";
import {
  ConnectError,
  connectSource,
  withLogin,
  type ConnectDeps,
  type ProviderSetup,
} from "./connect.ts";
import type { ColumnRole, PreviewColumn, TablePreview } from "./table-mapping.ts";

/** The presets a login can be made with (ADR 0027): each writes ordinary, visible entries. */
export const AUTH_PRESETS = ["none", "bearer", "basic", "api_key", "oauth2", "custom"] as const;
export type AuthPreset = (typeof AUTH_PRESETS)[number];

/** Rows of named secrets a "custom" login form posts. */
export const MAX_CUSTOM_SECRETS = 10;

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};

/** An origin as people paste it: a bare host, or any link on it. */
function originOf(value: string): string {
  if (value === "") return "";
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).origin;
  } catch {
    return value; // the schema says what's wrong with it
  }
}

/** What a login form posted, as the connector's credentials. Never echoes a secret in an error. */
export function readHttpLogin(form: FormData): Credentials {
  const auth = text(form, "auth") as AuthPreset;
  if (!AUTH_PRESETS.includes(auth)) throw new ConnectError("Choose how the API signs in.");
  const secrets: Record<string, string> = {};
  const need = (name: string, label: string, optional = false) => {
    const value = text(form, name);
    if (!value && !optional) throw new ConnectError(`${label} is required.`);
    secrets[name] = value;
  };
  let oauth: Credentials["oauth"];
  if (auth === "bearer") need("token", "Token");
  if (auth === "basic") {
    need("username", "Username");
    need("password", "Password", true);
  }
  if (auth === "api_key") need("api_key", "API key");
  if (auth === "oauth2") {
    need("client_id", "Client ID");
    need("client_secret", "Client secret");
    const tokenUrl = text(form, "token_url");
    if (!tokenUrl) throw new ConnectError("Token URL is required.");
    const scope = text(form, "scope");
    oauth = {
      tokenUrl,
      clientAuth: text(form, "client_auth") === "body" ? "body" : "basic",
      ...(scope ? { scope } : {}),
    };
  }
  if (auth === "custom") {
    for (let i = 0; i < MAX_CUSTOM_SECRETS; i++) {
      const name = text(form, `secret-name-${i}`).toLowerCase();
      const value = text(form, `secret-value-${i}`);
      if (!name && !value) continue;
      if (!name) throw new ConnectError(`Secret ${i + 1} needs a name.`);
      if (Object.hasOwn(secrets, name)) throw new ConnectError(`Two secrets are called ${name}.`);
      secrets[name] = value;
    }
    if (Object.keys(secrets).length === 0) throw new ConnectError("Add at least one secret.");
  }
  const origin = originOf(text(form, "origin"));
  const candidate = {
    ...(origin ? { origin } : {}),
    auth,
    secrets,
    ...(oauth ? { oauth } : {}),
  };
  const parsed = loginSchema.safeParse(candidate);
  if (!parsed.success) throw new ConnectError(loginProblem(parsed.error));
  return parsed.data;
}

function loginProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = String(issue?.path[0] ?? "");
  if (where === "origin") {
    return "API origin must be an https address, such as https://api.example.com, and is needed whenever the login has a secret.";
  }
  if (where === "oauth") {
    return issue?.path[1] === "tokenUrl"
      ? "Token URL must be an https address Backcast may reach."
      : "Client credentials need a client ID and secret.";
  }
  if (where === "secrets") {
    const name = issue?.path[1];
    if (name !== undefined) {
      return `The secret ${String(name).slice(0, 40)} must be named with lowercase letters, digits and _, and hold only visible characters.`;
    }
    return `${issue?.message ?? "The secrets aren't valid"}.`;
  }
  return "Backcast can't use those details. Check them and try again.";
}

/** What the wizard may know about a login: where its secrets go and their names. */
export interface LoginSummary {
  origin: string | null;
  auth: Credentials["auth"] | null;
  secretNames: string[];
}

export async function httpLoginSummary(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
): Promise<LoginSummary> {
  return withLogin(deps, setup, loginId, async (ctx) => {
    const login = loginSchema.parse(ctx.credentials);
    return {
      origin: login.origin ?? null,
      auth: login.auth ?? null,
      secretNames: secretNames(login),
    };
  });
}

/** The first headers and query a login's preset writes, for the person to see and edit. */
export function presetEntries(
  summary: LoginSummary,
): Pick<RequestConfig, "headers" | "query" | "url"> {
  const url = summary.origin ? `${summary.origin}/` : "https://";
  const names = new Set(summary.secretNames);
  if (summary.auth === "oauth2" || names.has("access_token")) {
    return {
      url,
      headers: [{ name: "Authorization", value: "Bearer {{secret.access_token}}" }],
      query: [],
    };
  }
  if (summary.auth === "bearer" && names.has("token")) {
    return {
      url,
      headers: [{ name: "Authorization", value: "Bearer {{secret.token}}" }],
      query: [],
    };
  }
  if (summary.auth === "basic" && names.has("basic")) {
    return { url, headers: [{ name: "Authorization", value: "{{secret.basic}}" }], query: [] };
  }
  if (summary.auth === "api_key" && names.has("api_key")) {
    return { url, headers: [{ name: "X-API-Key", value: "{{secret.api_key}}" }], query: [] };
  }
  return { url, headers: [], query: [] };
}

/** A posted request, checked by the connector's schema, with the first problem worded. */
export function parseRequest(posted: unknown): RequestConfig {
  const parsed = requestConfig.safeParse(
    posted && typeof posted === "object" ? { ...REQUEST_DEFAULTS, ...posted } : posted,
  );
  if (!parsed.success) throw new ConnectError(requestProblem(parsed.error));
  return parsed.data;
}

const PLACES: Record<string, string> = {
  url: "URL",
  headers: "Header",
  query: "Query parameter",
  body: "Body",
  pagination: "Pagination",
  recordsPath: "Records path",
  daysPerRequest: "Days per request",
  pauseSeconds: "Pause between requests",
  earliestDate: "Earliest date",
  dateColumn: "Date field",
  dateFromRequest: "Date from the request",
  labels: "Labels",
  measures: "Metrics",
  dimensions: "Text fields",
  timeZone: "Time zone",
};

function requestProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Backcast can't read that request.";
  const [where, index] = issue.path;
  const place = PLACES[String(where)] ?? "The request";
  const n = typeof index === "number" ? ` ${index + 1}` : "";
  const message = issue.code === "custom" ? issue.message : "isn't valid";
  return `${place}${n}: ${message}.`;
}

/** A login's secrets cover what the request refers to, and the request goes where they may go. */
function checkAgainstLogin(request: RequestConfig, summary: LoginSummary): void {
  const missing = [...secretsReferenced(request)].filter((n) => !summary.secretNames.includes(n));
  if (missing.length > 0) {
    throw new ConnectError(
      `This login has no secret called ${missing.join(", ")}. Its secrets are ${summary.secretNames.join(", ") || "none"}.`,
    );
  }
  let target: string | null = null;
  try {
    target = new URL(request.url).origin;
  } catch {
    // a URL with a placeholder in its host is refused by the schema
  }
  if (summary.origin && target !== summary.origin) {
    throw new ConnectError(
      `This login's secrets only go to ${summary.origin}, and the URL is on ${target ?? "another host"}. Use a login for that host.`,
    );
  }
}

/** A failed request in words the person can act on. Messages are the connector's, redacted. */
function httpError(error: unknown): unknown {
  if (error instanceof ConnectError) return error;
  if (error instanceof ReauthRequiredError) {
    return new ConnectError(
      `The API refused this login's secrets: ${error.message}. Add a new login.`,
    );
  }
  if (error instanceof AccessDeniedError) {
    return new ConnectError(`The API won't let this login read that: ${error.message}.`);
  }
  if (error instanceof RateLimitedError) {
    return new ConnectError("The API is limiting requests right now. Try again in a few minutes.");
  }
  if (error instanceof TransientError) {
    return new ConnectError(`The API didn't answer: ${error.message}. Try again in a minute.`);
  }
  if (error instanceof PermanentError) {
    return new ConnectError(`Backcast can't make that request: ${error.message}.`);
  }
  return error;
}

/** Test requests a workspace may make in a minute (ADR 0027), so the button can't probe hosts. */
export const TEST_LIMIT = { scope: "http-test", limit: 20, windowMs: 60_000 } as const;

/** A mapping as the wizard posts it, before the connector checks it as part of a config. */
const postedMapping = z.object({
  dateColumn: z.string().max(500).optional(),
  dateFromRequest: z.boolean().optional(),
  dimensions: z.array(z.string().max(500)).max(20),
  measures: z.array(z.string().max(500)).max(50),
  labels: z.record(z.string().max(500), z.string().trim().min(1).max(100)).optional(),
});

/** Counts a request against the workspace's limit, or refuses it with the wait. */
async function hitLimit(deps: ConnectDeps, limiter: RateLimiter): Promise<void> {
  const wait = await limiter.hit(deps.workspaceId);
  if (wait > 0) {
    throw new ConnectError(
      `That's ${TEST_LIMIT.limit} test requests in a minute. Try again in ${wait} seconds.`,
    );
  }
}

export interface TestPosted {
  request: unknown;
  mapping?: unknown;
  timeZone?: string | undefined;
}

export interface HttpTest {
  result: Omit<TestResult, "columns">;
  /** The first page's fields as the mapping step's columns. */
  preview: TablePreview;
  /** Each mapped metric's label and the `custom.` key it lands under, when a mapping was given. */
  keys: { label: string; key: string }[];
}

/**
 * One test request with a saved login, for the wizard: a refused secret is shown, never marks
 * the login, and counts against the workspace's limit.
 */
export async function testHttp(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
  posted: TestPosted,
  limiter: RateLimiter,
  fallbackZone: string,
): Promise<HttpTest> {
  const request = parseRequest(posted.request);
  const checked = posted.mapping === undefined ? null : postedMapping.safeParse(posted.mapping);
  if (checked && !checked.success) throw new ConnectError("Backcast can't read that mapping.");
  const mapping: TestMapping | undefined = checked?.data;
  const zone = posted.timeZone && isTimeZone(posted.timeZone) ? posted.timeZone : fallbackZone;
  await hitLimit(deps, limiter);
  try {
    const result = await withLogin(deps, setup, loginId, async (ctx) => {
      const login = loginSchema.parse(ctx.credentials);
      checkAgainstLogin(request, {
        origin: login.origin ?? null,
        auth: login.auth ?? null,
        secretNames: secretNames(login),
      });
      try {
        return await testRequest(
          request,
          login,
          zone,
          { http: ctx.http, signal: ctx.signal, log: ctx.log },
          mapping ? { mapping } : {},
        );
      } catch (error) {
        // Shown to the person who's testing: a test never marks the login for a new secret.
        if (error instanceof ReauthRequiredError) throw httpError(error);
        throw error;
      }
    });
    const { columns, ...rest } = result;
    const labels = mapping?.measures.map((f) => labelOf(mapping, f)) ?? [];
    const keys = mappings.customMetricKeys(labels);
    return {
      result: rest,
      preview: fieldPreview(columns, result.records ?? 0),
      keys: labels.map((label) => ({ label, key: `custom.${keys.get(label) ?? ""}` })),
    };
  } catch (error) {
    throw httpError(error);
  }
}

function labelOf(m: Pick<TestMapping, "labels"> | undefined, field: string): string {
  const labels = m?.labels ?? {};
  return Object.hasOwn(labels, field) ? (labels[field] ?? field) : field;
}

// On the normalized field path: a date word at either end, never inside another word.
const DATE_NAME = /^(date|day|datum|fecha|jour|week|month)|(date|day|datum|fecha|at|time)$/;

/** The first page's fields as the wizard's columns, with suggestions as a table's would have. */
export function fieldPreview(columns: readonly FieldColumn[], records: number): TablePreview {
  const seen = new Map<string, string>();
  const out: PreviewColumn[] = columns.map((c, index) => {
    const key = normalizeHeader(c.field);
    let problem: string | null = null;
    if (!key) problem = `${c.field || "A field"} has no letters or digits, so it can't be read.`;
    else if (seen.has(key)) {
      problem = `${c.field} reads the same as ${seen.get(key) ?? ""}: give one of them a label of its own after connecting.`;
    } else seen.set(key, c.field);
    const datesByName = c.filled > 0 && c.dates >= c.filled * 0.8 && DATE_NAME.test(key);
    const suggested: ColumnRole =
      problem !== null || c.filled === 0 || datesByName
        ? "skip"
        : c.numbers >= c.filled * 0.8
          ? "number"
          : "text";
    return {
      index,
      header: c.field,
      samples: c.samples,
      filled: c.filled,
      dates: c.dates,
      numbers: c.numbers,
      problem,
      suggested,
    };
  });
  let suggestedDate: string | null = null;
  let best = 0;
  for (const c of out) {
    if (c.problem !== null || c.filled === 0 || c.dates < c.filled / 2) continue;
    const score =
      c.dates / Math.max(records, 1) + (DATE_NAME.test(normalizeHeader(c.header)) ? 1 : 0);
    if (score > best) [best, suggestedDate] = [score, c.header];
  }
  return { rows: records, columns: out, suggestedDate };
}

export interface ConnectPosted {
  request: unknown;
  mapping: unknown;
  timeZone: string;
  name: string;
}

/**
 * Saves the request and mapping as a connection, after the connector's own check. The check
 * sends the request, so it counts against the same per-workspace limit as a test request.
 */
export async function connectHttp(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  posted: ConnectPosted,
  limiter: RateLimiter,
): Promise<string> {
  const request = parseRequest(posted.request);
  const mapping = postedMapping.safeParse(posted.mapping);
  if (!mapping.success) throw new ConnectError("Backcast can't read that mapping.");
  const parsed = configSchema.safeParse({
    ...request,
    ...mapping.data,
    timeZone: posted.timeZone,
  });
  if (!parsed.success) throw new ConnectError(requestProblem(parsed.error));
  const config: Config = parsed.data;
  await hitLimit(deps, limiter);
  try {
    checkAgainstLogin(request, await httpLoginSummary(deps, setup, loginId));
    const name = Array.from(posted.name.trim() || requestName(request.url))
      .slice(0, 200)
      .join("");
    // The connector's check sends the request once more, through the same guard.
    return await connectSource(deps, setup, brandId, loginId, {
      id: requestId(config),
      name,
      config: config as unknown as Record<string, unknown>,
    });
  } catch (error) {
    throw httpError(error);
  }
}
