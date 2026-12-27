// One connection's sync: every stream read through the SDK's runSync into raw, then mapped into wh,
// with its state saved. The job and dispatcher that call this come separately (ADR 0008).
import {
  AccessDeniedError,
  addDays,
  configReadBy,
  ContractViolationError,
  dayIn,
  freshCredentials,
  initialStreamState,
  nextState,
  PICKED_STREAM,
  pickStates,
  picksOf,
  ReauthRequiredError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  liveIdsDue,
  runLiveIds,
  runPickedSync,
  runSync,
  TransientError,
  type ConnectorContext,
  type ConnectorDefinition,
  type CredentialStore,
  type DateWindow,
  type Destination,
  type FieldPick,
  type LiveIdsOutcome,
  type StreamDefinition,
  type StreamState,
  type SyncResult,
} from "@backcast/connectors-sdk";
import { redactText, type Logger } from "@backcast/core";
import {
  brands,
  clearLiveIdsHeld,
  connections,
  credentialStore,
  connectionPicks,
  linkedLogins,
  markFieldPicksLive,
  markLoginReauth,
  MissingCredentialsError,
  recordLinkFailure,
  recordLinkOk,
  recordPickCatalog,
  releasedLiveIdPasses,
  syncState,
  type Connection,
  type LinkedLogin,
  type SyncError,
  type Vault,
} from "@backcast/db";
import { mappings, pickedDestination, rawDestination } from "@backcast/warehouse";
import { catalogDue, readPickCatalog } from "./pick-catalog.ts";
import { planRange } from "./backfill.ts";
import { connectorHttp } from "./http.ts";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

export interface SyncDeps {
  db: Connection;
  vault: Vault;
  /** Connectors by provider id. */
  connectors: ReadonlyMap<string, ConnectorDefinition<unknown, unknown>>;
  log: Logger;
  http?: (request: Request) => Promise<Response>;
  now?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export interface SyncRequest {
  workspaceId: string;
  connectionId: string;
  mode: "incremental" | "backfill";
  /**
   * With mode "backfill": read only these days, as each stream allows (`planRange`), instead of
   * carrying on the connection's own backfill. Read through the same guard; it moves no cursor.
   */
  range?: DateWindow;
  /** Aborts the platform calls: the job's own signal. Defaults to DEFAULT_TIMEOUT_MS. */
  signal?: AbortSignal;
}

/** A run that hasn't finished in this long is cut off, so a hung platform can't hold a worker. */
export const DEFAULT_TIMEOUT_MS = 25 * 60_000;

/** A link that can't reach its account waits 2^failures minutes, up to a day (ADR 0010). */
export function linkBackoffMs(failures: number): number {
  return Math.min(2 ** Math.min(failures, 20) * 60_000, 24 * 60 * 60_000);
}

/** How long a spent login quota waits when the platform doesn't say when it refills. */
const LOGIN_QUOTA_WAIT_MS = 60 * 60_000;

/** A failure that belongs to the login or its link (ADR 0010): the next login may do better. */
function failsTheLogin(error: unknown): boolean {
  return (
    error instanceof ReauthRequiredError ||
    error instanceof AccessDeniedError ||
    (error instanceof QuotaExhaustedError && error.scope === "login")
  );
}

/**
 * Why a stream failed when no login was left to serve it, from what each login tried this run
 * failed with, and the linked logins the run didn't try (`untried`: dead, or their link backing
 * off after `lastError`). Every login refused by the platform for this account, now or when its
 * link last failed: the account's access is what needs fixing, not a sign-in (`access_denied`).
 * A login only waiting out its own quota says nothing either way. Anything else, a login needing
 * reauth above all, or nothing refused at all: `no_login`.
 */
export function noLoginLeftCode(
  errors: readonly unknown[],
  untried: readonly Pick<LinkedLogin, "status" | "lastError">[] = [],
): SyncError {
  const waiting = (e: unknown) => e instanceof QuotaExhaustedError && e.scope === "login";
  const failed = errors.filter((e) => !waiting(e));
  const skipped = untried.filter((l) => l.status !== "ok" || l.lastError !== "QuotaExhaustedError");
  const refused =
    failed.every((e) => e instanceof AccessDeniedError) &&
    skipped.every((l) => l.status === "ok" && l.lastError === "AccessDeniedError");
  return refused && failed.length + skipped.length > 0 ? "access_denied" : "no_login";
}

/** When a spent login quota refills: the platform's word, or an hour when it doesn't say. */
function loginQuotaRefill(error: QuotaExhaustedError, now: string): Date {
  return error.resetsAt !== undefined && !Number.isNaN(Date.parse(error.resetsAt))
    ? new Date(error.resetsAt)
    : new Date(Date.parse(now) + LOGIN_QUOTA_WAIT_MS);
}

/**
 * When no login was left to serve a connection, whether its streams only wait: a login tried this
 * run spent its own quota (Meta's error 17), or one skipped is still waiting out its own, and no
 * linked login needs signing in again. Then the earliest instant one of those quotas refills, when
 * a login can serve it again; otherwise null, and the streams fail with `noLoginLeftCode`.
 */
export function loginQuotaWait(
  errors: readonly unknown[],
  now: string,
  untried: readonly Pick<LinkedLogin, "status" | "lastError" | "notBefore">[] = [],
): string | null {
  const signIn =
    errors.some((e) => e instanceof ReauthRequiredError || e instanceof MissingCredentialsError) ||
    untried.some((l) => l.status !== "ok");
  if (signIn) return null;
  const refills: number[] = [];
  for (const e of errors) {
    if (e instanceof QuotaExhaustedError && e.scope === "login") {
      refills.push(loginQuotaRefill(e, now).getTime());
    }
  }
  // A login skipped because it's still waiting out its quota from an earlier run counts too: it
  // may refill before any spent this run.
  for (const l of untried) {
    if (l.lastError === "QuotaExhaustedError" && l.notBefore !== null) {
      refills.push(Date.parse(l.notBefore));
    }
  }
  return refills.length === 0 ? null : new Date(Math.min(...refills)).toISOString();
}

/**
 * Why a stream failed, as the fixed code sync_state keeps (migration 0031): never the message,
 * which can quote the platform's response. Null for a spent quota, which the stream's status
 * already says and which isn't a failure.
 */
export function syncErrorCode(error: unknown): SyncError | null {
  if (error instanceof QuotaExhaustedError) return null;
  if (error instanceof ReauthRequiredError || error instanceof MissingCredentialsError) {
    return "no_login";
  }
  if (error instanceof AccessDeniedError) return "access_denied";
  if (error instanceof RateLimitedError || error instanceof TransientError) {
    return "platform_unavailable";
  }
  if (error instanceof ContractViolationError) return "bad_data";
  if (error instanceof PermanentError) return "platform_refused";
  return "unknown";
}

export interface StreamOutcome {
  stream: string;
  status: StreamState["status"];
  /** Raw rows written. */
  rows: number;
  /** wh rows the loaded windows and groups now hold. */
  whRows: number;
  error?: string;
  /** Rows landed but stay in raw: the stream has no wh mapping yet. */
  warning?: string;
  /** Not read: its quota is spent until then. */
  waitingUntil?: string;
  /** What its live-id pass did (ADR 0041), when one ran and finished. */
  liveIds?: LiveIdsOutcome;
}

export type SyncOutcome =
  { skipped: string } | { skipped?: undefined; runId: string; streams: StreamOutcome[] };

/**
 * Syncs every stream of one connection, in order, through its logins in priority order (ADR 0010).
 * A failure that belongs to a login or its link (a dead login, no access to this account, a spent
 * login quota) is recorded there and the next login carries on, the same stream read again.
 * Failures a stream can record (account quota, contract violations, held restatements, no login
 * left) go into its sync state and the next stream runs. Anything else, such as the database
 * going away, throws, and the job retries.
 */
export async function syncConnection(deps: SyncDeps, req: SyncRequest): Promise<SyncOutcome> {
  const { db, workspaceId, connectionId } = { db: deps.db, ...req };
  const now = deps.now ?? (() => new Date().toISOString());
  const log = deps.log.child({ workspaceId, connectionId });

  const [connection] = await db.tenant.withWorkspace(workspaceId, (tx) =>
    tx
      .select({
        provider: connections.provider,
        config: connections.config,
        accountTimeZone: connections.accountTimeZone,
        enabled: connections.enabled,
        reportTz: brands.reportingTimeZone,
      })
      .from(connections)
      .innerJoin(
        brands,
        and(eq(brands.workspaceId, connections.workspaceId), eq(brands.id, connections.brandId)),
      )
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId))),
  );
  if (!connection) return { skipped: "no such connection in this workspace" };
  if (!connection.enabled) return { skipped: "connection is disabled" };
  const connector = deps.connectors.get(connection.provider);
  if (!connector) return { skipped: `no connector for ${connection.provider}` };

  const inWorkspace = <T>(fn: Parameters<typeof db.tenant.withWorkspace<T>>[1]) =>
    db.tenant.withWorkspace(workspaceId, fn);
  const links = await inWorkspace((tx) => linkedLogins(tx, workspaceId, connectionId));
  // Logins that can serve now: alive, and their link not backing off. The dispatcher only queues
  // connections that have one; this catches a login that died since.
  const usable = links.filter(
    (l) =>
      l.status === "ok" && (l.notBefore === null || Date.parse(l.notBefore) <= Date.parse(now())),
  );
  if (links.length === 0) return { skipped: "the connection has no login" };
  if (usable.length === 0) return { skipped: "no login can serve the connection now" };
  // The linked logins this run won't try: what they last failed with still says what to fix.
  const untried = links.filter((l) => !usable.includes(l));

  const stateRows = await db.tenant.withWorkspace(workspaceId, (tx) =>
    tx
      .select()
      .from(syncState)
      .where(and(eq(syncState.workspaceId, workspaceId), eq(syncState.connectionId, connectionId))),
  );
  const states = new Map(stateRows.map((row) => [row.stream, toStreamState(row)]));
  // Each stream's complete day so far: runs serialize per connection, so it's read once here.
  const completed = new Map(stateRows.map((row) => [row.stream, row.completeThrough]));
  const runId = randomUUID();
  const streams: StreamOutcome[] = [];
  const record = async (
    stream: string,
    state: StreamState,
    outcome: Omit<StreamOutcome, "stream" | "status">,
    completeThrough?: string,
    // Null clears it (a clean run); undefined leaves it (a run that only waited).
    lastError?: SyncError | null,
    // Why its live-id pass was held; null clears it (a pass that wasn't), undefined leaves it.
    liveIdsHeld?: string | null,
  ) => {
    const saved = await saveState(db, {
      workspaceId,
      connectionId,
      // The part of the config this stream reads: a change to another part (a pick, ADR 0044)
      // leaves its state good.
      readBy: (config) => configReadBy(connector, stream, config),
      config: connection.config,
      stream,
      state,
      ...(completeThrough === undefined ? {} : { completeThrough }),
      lastError: { code: lastError, at: new Date(now()) },
      ...(liveIdsHeld === undefined ? {} : { liveIdsHeld }),
    });
    // Remapped while the run read it: the next run starts over under the new config.
    if (!saved)
      log.warn("the connection changed or was removed during the run; its state isn't kept", {
        stream,
      });
    streams.push({ stream, status: state.status, ...outcome });
    if (outcome.warning) log.warn(outcome.warning, { stream });
    if (outcome.error)
      log.warn("stream sync failed", { stream, status: state.status, error: outcome.error });
  };

  // Failures before any stream is read apply to every stream.
  const failAll = async (code: SyncError, error: string) => {
    for (const s of connector.streams) {
      await record(
        s.name,
        nextState(states.get(s.name) ?? null, { ok: false, status: "failing" }),
        { rows: 0, whRows: 0, error },
        undefined,
        code,
      );
    }
    return { runId, streams };
  };

  const config = connector.configSchema.safeParse(connection.config);
  // Never quote the config's values in the error: only where it failed.
  if (!config.success) {
    return failAll(
      "config",
      `config fails the connector's schema at ${config.error.issues[0]?.path.join(".") || "(root)"}`,
    );
  }
  if (
    connection.accountTimeZone === null &&
    connector.streams.some((s) => s.timeZone === "account")
  ) {
    return failAll("no_time_zone", "the connection has no account time zone yet");
  }
  const accountTimeZone = connection.accountTimeZone ?? "UTC";

  // A held live-id pass a person released (ADR 0041), before any read: once, with the hold lifted,
  // on the ids it staged. One past its week is left; the next weekly listing is compared as usual.
  if (req.mode === "incremental" && !req.range) {
    const released = connector.streams.some((s) => s.liveIds)
      ? await inWorkspace((tx) => releasedLiveIdPasses(tx, connectionId, new Date(now())))
      : [];
    for (const pass of released) {
      const fields = { stream: pass.stream, listingId: pass.listingId, userId: pass.releasedBy };
      if (pass.stale) {
        log.info("released live-id pass is over 7 days old; the next listing is used", fields);
        continue;
      }
      const outcome = await rawDestination({
        db,
        workspaceId,
        runId,
        streams: connector.streams,
        provider: connection.provider,
      }).reconcileLiveIds(pass.listingId, { holdLifted: true });
      await inWorkspace((tx) => clearLiveIdsHeld(tx, connectionId, pass.stream));
      log.info("released live-id pass ran", {
        ...fields,
        listed: outcome.listed,
        heldGroups: outcome.heldGroups,
        deleted: outcome.held === false ? outcome.deleted : 0,
      });
    }
  }
  const store = credentialStore(db, deps.vault, workspaceId) satisfies CredentialStore;
  // The workspace's pseudonymizer (ADR 0034): the connector gets the function, never its key.
  const pseudonymize = await db.tenant.withWorkspace(workspaceId, (tx) =>
    deps.vault.pseudonymizer(tx),
  );
  const ctx: ConnectorContext<unknown, unknown> = {
    connectionId,
    // Set, with the credentials, by nextLogin before anything is read.
    loginId: "",
    credentials: undefined,
    config: config.data,
    accountTimeZone,
    http: deps.http ?? connectorHttp,
    log: (message: string, fields?: Record<string, unknown>) => log.info(message, fields),
    signal: req.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    reportUsage: (usage) => log.debug("platform usage", { ...usage }),
    pseudonymize,
  };

  // Records a failure where it belongs: on the login when it's dead, on the link otherwise.
  // What each login that couldn't serve the connection failed with this run, so the stream's
  // code says what to fix when none is left (`noLoginLeftCode`).
  const loginErrors: unknown[] = [];
  const loginFailed = async (loginId: string, error: unknown) => {
    loginErrors.push(error);
    log.warn("login can't serve the connection", { loginId, error: describe(error) });
    if (error instanceof ReauthRequiredError || error instanceof MissingCredentialsError) {
      await inWorkspace((tx) => markLoginReauth(tx, workspaceId, loginId));
      return;
    }
    const quota = error instanceof QuotaExhaustedError;
    const notBefore = (failures: number) =>
      quota
        ? loginQuotaRefill(error, now())
        : new Date(Date.parse(now()) + linkBackoffMs(failures));
    // The base class's name, never the message or a connector's own subclass name.
    const errorClass =
      error instanceof AccessDeniedError
        ? "AccessDeniedError"
        : quota
          ? "QuotaExhaustedError"
          : "PermanentError";
    await inWorkspace((tx) =>
      recordLinkFailure(tx, workspaceId, connectionId, loginId, {
        errorClass,
        notBefore,
        countsAsFailure: !quota,
      }),
    );
  };

  // Moves on to the next usable login whose credentials open and refresh. False when none is left.
  const queue = [...usable];
  let lastLoginError: unknown;
  const nextLogin = async (): Promise<boolean> => {
    for (let link = queue.shift(); link; link = queue.shift()) {
      try {
        ctx.credentials = await freshCredentials(
          connector,
          store,
          { ...ctx, loginId: link.loginId },
          { now: now() },
        );
        ctx.loginId = link.loginId;
        return true;
      } catch (error) {
        // A busy lock or a platform hiccup is the job's to retry. A broken refresh (a
        // PermanentError) backs this link off like any other failure of the login.
        const recorded =
          failsTheLogin(error) ||
          error instanceof MissingCredentialsError ||
          error instanceof PermanentError;
        if (!recorded) throw error;
        lastLoginError = error;
        await loginFailed(link.loginId, error);
      }
    }
    return false;
  };
  const noLoginLeft = () =>
    `no login could serve the connection${lastLoginError === undefined ? "" : `: ${describe(lastLoginError)}`}`;

  if (!(await nextLogin())) {
    // Every login is waiting out its own quota: the streams wait with them, rather than fail.
    const wait = loginQuotaWait(loginErrors, now(), untried);
    if (wait === null) return failAll(noLoginLeftCode(loginErrors, untried), noLoginLeft());
    for (const s of connector.streams) {
      const state = nextState(states.get(s.name) ?? null, {
        ok: false,
        status: "quota_exhausted",
        notBefore: wait,
      });
      await record(s.name, state, { rows: 0, whRows: 0, waitingUntil: wait });
    }
    return { runId, streams };
  }
  const servedBy = new Set<string>();
  let loginsLeft = true;

  const zoneOf = (stream: StreamDefinition<unknown, unknown>) =>
    stream.timeZone === "account"
      ? accountTimeZone
      : stream.timeZone === "utc"
        ? "UTC"
        : stream.timeZone.fixed;

  // An account's quota that runs out is the connection's, not the stream's: once one stream hits
  // it, the rest wait too instead of spending more.
  let quotaUntil: string | null = null;

  for (const stream of connector.streams) {
    // Out of time or stopping: leave the remaining streams for the next run.
    ctx.signal.throwIfAborted();
    const previous = states.get(stream.name) ?? null;
    const waitUntil = quotaUntil ?? previous?.notBefore ?? null;
    if (waitUntil !== null && Date.parse(waitUntil) > Date.parse(now())) {
      const state = quotaUntil
        ? nextState(previous, { ok: false, status: "quota_exhausted", notBefore: quotaUntil })
        : previous;
      if (state) await record(stream.name, state, { rows: 0, whRows: 0, waitingUntil: waitUntil });
      continue;
    }
    if (!loginsLeft) {
      await record(
        stream.name,
        nextState(previous, { ok: false, status: "failing" }),
        { rows: 0, whRows: 0, error: noLoginLeft() },
        undefined,
        noLoginLeftCode(loginErrors, untried),
      );
      continue;
    }

    // What this run lands, so the same windows and groups are mapped into wh after.
    const windows: DateWindow[] = [];
    const groups: string[] = [];
    const raw = rawDestination({
      db,
      workspaceId,
      runId,
      streams: connector.streams,
      provider: connection.provider,
    });
    const destination: Destination = {
      countRows: (...args) => raw.countRows(...args),
      replaceWindow: async (id, name, window, rows) => {
        await raw.replaceWindow(id, name, window, rows);
        windows.push(window);
      },
      replaceGroups: async (id, name, column, replaced, rows) => {
        await raw.replaceGroups(id, name, column, replaced, rows);
        groups.push(...replaced);
      },
      // A live-id pass deletes from raw and wh together, so it adds nothing for wh to load.
      beginLiveIds: (...args) => raw.beginLiveIds(...args),
      stageLiveIds: (...args) => raw.stageLiveIds(...args),
      reconcileLiveIds: (...args) => raw.reconcileLiveIds(...args),
      abandonLiveIds: (...args) => raw.abandonLiveIds(...args),
    };
    // One day for every read of this stream, and for what the reads make complete.
    const today = dayIn(now(), zoneOf(stream));
    // A range a person asked for: this stream's part of it, within its limits, or nothing.
    const plan = req.range ? planRange(stream, today, req.range) : null;
    if (req.range && plan === null) continue;
    // runSync's own backfill, pointed at the plan: it starts the day after the window and stops
    // at its first day, through the same chunking, retries and restatement guard as every run.
    const planned = plan
      ? {
          connector: { ...connector, streams: [{ ...stream, backfillDays: plan.backfillDays }] },
          state: { ...(previous ?? initialStreamState()), backfilledFrom: plan.before },
        }
      : { connector, state: previous };
    // Set when the raw table refused the rows, so the error is worded as bad data.
    let refused = false;
    const run = async (): Promise<SyncResult> => {
      try {
        return await runSync(planned.connector, stream.name, ctx, destination, {
          today,
          mode: req.mode,
          state: planned.state,
          now,
          ...(deps.sleep ? { sleep: deps.sleep } : {}),
        });
      } catch (error) {
        // The raw write refused the rows: recorded like any contract violation. Anything else is
        // the job's to retry.
        if (!(error instanceof PermanentError)) throw error;
        refused = true;
        return { state: nextState(previous, { ok: false, status: "failing" }), windows: [], error };
      }
    };
    // Every window any attempt landed, by window: the last attempt's outcome for each stands.
    const landed = new Map<string, SyncResult["windows"][number]>();
    // One read through the current login. A token the platform refused before its expiry is
    // refreshed once and read again before the login is given up on. `loginError` says the
    // failure is the login's or its link's, so the next login should try.
    const attempt = async (): Promise<{ result: SyncResult; loginError?: unknown }> => {
      let result = await run();
      if (result.error instanceof ReauthRequiredError && connector.refresh) {
        try {
          const refreshed = await freshCredentials(connector, store, ctx, {
            now: now(),
            rejected: ctx.credentials,
          });
          if (JSON.stringify(refreshed) !== JSON.stringify(ctx.credentials)) {
            ctx.credentials = refreshed;
            result = await run();
          }
        } catch (error) {
          const recorded =
            error instanceof ReauthRequiredError ||
            error instanceof PermanentError ||
            error instanceof AccessDeniedError;
          if (!recorded) throw error;
          // The refresh says whose failure it is: a denied account or a broken refresh backs
          // off the link, as it would at the start of the run, rather than killing the login.
          if (!(error instanceof ReauthRequiredError)) return { result, loginError: error };
        }
      }
      for (const w of result.windows) landed.set(`${w.window.from}/${w.window.to}`, w);
      return failsTheLogin(result.error) ? { result, loginError: result.error } : { result };
    };

    let { result, loginError } = await attempt();
    // The login or its link failed: on to the next login, and read the stream again.
    while (loginError !== undefined) {
      lastLoginError = loginError;
      await loginFailed(ctx.loginId, loginError);
      if (!(await nextLogin())) {
        loginsLeft = false;
        break;
      }
      ({ result, loginError } = await attempt());
    }
    // Every login is waiting out its own quota: this stream and the rest wait with them.
    const loginWait = loginsLeft ? null : loginQuotaWait(loginErrors, now(), untried);
    if (result.error === undefined && !servedBy.has(ctx.loginId)) {
      servedBy.add(ctx.loginId);
      const loginId = ctx.loginId;
      await inWorkspace((tx) =>
        recordLinkOk(tx, workspaceId, connectionId, loginId, new Date(now())),
      );
    }
    // Reauth and a login's quota live on the login and its link, never the stream (ADR 0010):
    // with no login left, the stream is failing, unless every login is only waiting out its own
    // quota, when it waits for the first to refill.
    if (loginError !== undefined && loginWait !== null) {
      result = {
        ...result,
        state: nextState(previous, { ok: false, status: "quota_exhausted", notBefore: loginWait }),
      };
    } else if (loginError !== undefined || result.state.status === "reauth_required") {
      result = { ...result, state: nextState(previous, { ok: false, status: "failing" }) };
    }
    if (result.state.status === "quota_exhausted") quotaUntil = result.state.notBefore;

    // Raw rows from every attempt, counted once per window, as wh maps them below.
    const rows = [...landed.values()].reduce((n, w) => n + (w.held ? 0 : w.rows), 0);
    const held = result.windows.find((w) => w.held)?.held;
    const failed = result.error !== undefined || held !== undefined;
    // A requested range only reads: the stream's own state (its cursor, how far its backfill has
    // reached, its last clean sync) moves only to record a failure or a wait.
    let state = plan ? rangeState(previous, result.state) : result.state;
    let error =
      result.error === undefined
        ? held
        : loginError !== undefined
          ? loginWait !== null
            ? undefined
            : noLoginLeft()
          : describe(result.error);
    let code: SyncError | null | undefined =
      result.error === undefined
        ? held === undefined
          ? null
          : "held"
        : loginError !== undefined
          ? loginWait !== null
            ? undefined
            : noLoginLeftCode(loginErrors, untried)
          : refused
            ? "bad_data"
            : syncErrorCode(result.error);
    if (plan !== null && result.error !== undefined && ctx.signal.aborted) {
      // A requested range cut off by its deadline hasn't failed: the job queues the rest again.
      // The stream keeps its state and its last error.
      state = previous ?? initialStreamState();
      code = undefined;
    }
    let warning: string | undefined;

    // Whatever landed in raw is mapped, even when a later window failed.
    let whRows = 0;
    try {
      const load = {
        db,
        workspaceId,
        connectionId,
        stream: stream.name,
        runId,
        sourceTz: zoneOf(stream),
      };
      // A stream read again through another login lands some windows and groups twice.
      const landedWindows = [...new Map(windows.map((w) => [`${w.from}/${w.to}`, w])).values()];
      const landedGroups = [...new Set(groups)];
      const groupLoader = mappings.groupLoaderFor(connection.provider, stream.name);
      const windowLoader = mappings.windowLoaderFor(connection.provider, stream.name);
      if (
        (landedGroups.length > 0 && !groupLoader) ||
        (landedWindows.length > 0 && !windowLoader)
      ) {
        warning = `no wh mapping for ${connection.provider}/${stream.name}: rows stay in raw`;
      }
      if (landedGroups.length > 0 && groupLoader) {
        whRows += await groupLoader({
          ...load,
          groups: landedGroups,
          reportTz: connection.reportTz,
        });
      }
      for (const window of landedWindows) {
        if (windowLoader) whRows += await windowLoader({ ...load, window });
      }
    } catch (whError) {
      const message = `loading wh: ${describe(whError)}`;
      if (failed) {
        // The run's own failure stands; this is added to it, not counted again.
        error = `${error ?? ""}; ${message}`;
      } else {
        // Keep the previous state, so the same windows are read and mapped again next run.
        state = nextState(previous, { ok: false, status: "failing" });
        error = message;
        code = "warehouse";
      }
    }
    const clean = error === undefined && state.status === "ok";
    // The live-id pass (ADR 0041): after a clean incremental read that landed in wh, when due.
    // Its failure or hold leaves the stream's own status, error and completeness alone.
    let liveIds: LiveIdsOutcome | undefined;
    let liveIdsHeld: string | null | undefined;
    if (
      clean &&
      warning === undefined &&
      req.mode === "incremental" &&
      !req.range &&
      result.windows.length > 0 &&
      liveIdsDue(stream, state, now())
    ) {
      const listed = await runLiveIds(connector, stream.name, ctx, destination, {
        state,
        now,
        ...(deps.sleep ? { sleep: deps.sleep } : {}),
      });
      state = listed.state;
      liveIds = listed.outcome;
      if (listed.error !== undefined) {
        log.warn("live-id listing failed; nothing was removed", {
          stream: stream.name,
          error: describe(listed.error),
        });
      } else if (liveIds && liveIds.held !== false) {
        liveIdsHeld = liveIds.held;
        log.warn("live-id pass held; nothing was removed", {
          stream: stream.name,
          listed: liveIds.listed,
          heldGroups: liveIds.heldGroups,
          missing: liveIds.missing,
        });
      } else if (liveIds) {
        liveIdsHeld = null;
        log.info("live-id pass", {
          stream: stream.name,
          listed: liveIds.listed,
          heldGroups: liveIds.heldGroups,
          deleted: liveIds.deleted,
        });
      }
    }
    await record(
      stream.name,
      state,
      {
        rows,
        whRows,
        ...(error ? { error } : {}),
        ...(warning ? { warning } : {}),
        ...(liveIds ? { liveIds } : {}),
      },
      // Only a clean run whose rows all reached wh makes days complete.
      clean && warning === undefined
        ? madeComplete(
            stream,
            today,
            completed.get(stream.name) ?? null,
            [...landed.values()].filter((w) => !w.held).map((w) => w.window),
          )
        : undefined,
      // A clean run clears the last error; a spent quota (no code) leaves it.
      clean ? null : (code ?? undefined),
      liveIdsHeld,
    );
  }

  // Picked fields (ADR 0044), after the standard streams so they never wait on picks: through the
  // login that served the streams, on a run of the connection's own (a requested range reads its
  // standard streams only).
  const picks = connector.fields && !req.range ? pickedOf(connection.config) : [];
  if (connector.fields && picks.length > 0 && loginsLeft && quotaUntil === null) {
    ctx.signal.throwIfAborted();
    const previous = states.get(PICKED_STREAM) ?? null;
    const families = connector.fields.families;
    const base = connector.streams.find((s) => s.name === families[0]?.cutOf);
    const zone = base ? zoneOf(base) : accountTimeZone;
    const today = dayIn(now(), zone);
    const waitUntil = previous?.notBefore ?? null;
    if (waitUntil !== null && Date.parse(waitUntil) > Date.parse(now())) {
      await record(PICKED_STREAM, previous as StreamState, {
        rows: 0,
        whRows: 0,
        waitingUntil: waitUntil,
      });
      return { runId, streams };
    }
    // Once a day, the catalog says which picked fields the platform still has (Decision 10).
    const stored = await inWorkspace((tx) => connectionPicks(tx, connectionId));
    const at = new Date(now());
    if (catalogDue(stored, at)) {
      const judged = await readPickCatalog(connector, ctx, stored, (m, f) => log.warn(m, f));
      if (judged) await inWorkspace((tx) => recordPickCatalog(tx, connectionId, { ...judged, at }));
    }
    const result = await runPickedSync(
      connector,
      ctx,
      pickedDestination({ db, workspaceId, runId, sourceTz: zone }),
      {
        today,
        mode: req.mode,
        state: previous,
        picks,
        now,
        ...(deps.sleep ? { sleep: deps.sleep } : {}),
      },
    );
    const rows = result.windows.reduce((n, w) => n + (w.held ? 0 : w.rows), 0);
    const held = result.windows.find((w) => w.held)?.held;
    const error = result.error === undefined ? held : describe(result.error);
    const code: SyncError | null | undefined =
      result.error === undefined
        ? held === undefined
          ? null
          : "held"
        : result.state.status === "quota_exhausted"
          ? undefined
          : syncErrorCode(result.error);
    if (result.notes.redacted + result.notes.cut + result.notes.capped.length > 0) {
      log.info("picked fields landed with changes", {
        redacted: result.notes.redacted,
        cut: result.notes.cut,
        capped: result.notes.capped.length,
      });
    }
    // What the picks' statuses follow: the platform no longer has a field, or a pick's year is in.
    const missing = picks
      .filter((p) => p.fields.some((f) => result.missing.includes(f.id)))
      .map((p) => p.key);
    const loaded = picksBackfilled(connector, picks, result.state, today);
    await inWorkspace(async (tx) => {
      if (missing.length > 0) {
        await recordPickCatalog(tx, connectionId, { seen: [], missing, at: new Date(now()) });
      }
      await markFieldPicksLive(tx, connectionId, loaded);
    });
    const clean = error === undefined && result.state.status === "ok";
    await record(
      PICKED_STREAM,
      result.state,
      { rows, whRows: rows, ...(error ? { error } : {}) },
      // The days every pick has read through, so a query waits for picks as for any stream. A
      // run that read only some picks (the rest not yet due) makes nothing newly complete; a pick
      // the platform no longer has doesn't hold the others back.
      clean &&
        base &&
        picks.every(
          (p) =>
            missing.includes(p.key) ||
            result.windows.some((w) => !w.held && w.picks.includes(p.key)),
        )
        ? madeComplete(
            base,
            today,
            completed.get(PICKED_STREAM) ?? null,
            result.windows.filter((w) => !w.held).map((w) => w.window),
          )
        : undefined,
      clean ? null : (code ?? undefined),
    );
  }
  return { runId, streams };
}

/** The picks a connection's stored config holds; none when they don't parse. */
function pickedOf(config: unknown): FieldPick[] {
  try {
    return picksOf(config);
  } catch {
    return [];
  }
}

/**
 * The picks whose history is in: each has loaded back to its family's backfill start (the base
 * stream's `backfillDays` before today, less its lag).
 */
export function picksBackfilled(
  connector: ConnectorDefinition<unknown, unknown>,
  picks: readonly FieldPick[],
  state: StreamState,
  today: string,
): string[] {
  const states = pickStates(state);
  return picks
    .filter((pick) => {
      const from = states[pick.key]?.from;
      const family = connector.fields?.families.find((f) => f.id === pick.fields[0]?.family);
      const base = connector.streams.find((s) => s.name === family?.cutOf);
      if (!from || !base) return false;
      const target = addDays(addDays(today, -base.reportingLagDays), -(base.backfillDays - 1));
      return from <= target;
    })
    .map((pick) => pick.key);
}

/**
 * Where a stream's complete day stands after a clean run: the day before `today`, less the
 * source's lag, once the run read every day from the day after the last complete one through it.
 * A run that skipped days (an outage longer than the restatement window), or only backfilled older
 * windows, leaves it where it was, as does a snapshot stream, which only ever reads today. Never
 * moves back. Undefined: nothing to record.
 */
export function madeComplete(
  stream: Pick<StreamDefinition<unknown, unknown>, "reportingLagDays" | "grain">,
  today: string,
  previous: string | null,
  read: readonly DateWindow[],
): string | undefined {
  if (stream.grain === "snapshot" || read.length === 0) return undefined;
  const through = addDays(today, -1 - stream.reportingLagDays);
  if (previous !== null && previous >= through) return undefined;
  const sorted = [...read].sort((a, b) => a.from.localeCompare(b.from));
  // The first day that must be read: the day after the last complete one, or, the first time,
  // wherever the reads start.
  let next = previous === null ? (sorted[0] as DateWindow).from : addDays(previous, 1);
  for (const w of sorted) {
    if (w.from > next) break; // a gap
    if (w.to >= next) next = addDays(w.to, 1);
  }
  return next > through ? through : undefined;
}

/**
 * A stream's state after reading a requested range: as it was when the read went through, since
 * a range doesn't move its cursor, backfill or last clean sync; a failure or a spent quota is
 * recorded on it as any run's would be.
 */
export function rangeState(previous: StreamState | null, after: StreamState): StreamState {
  if (after.status === "ok") return previous ?? initialStreamState();
  if (after.status === "quota_exhausted") {
    return nextState(previous, {
      ok: false,
      status: "quota_exhausted",
      ...(after.notBefore === null ? {} : { notBefore: after.notBefore }),
    });
  }
  return nextState(previous, { ok: false, status: "failing" });
}

/**
 * An error as one line for the sync run and stream rows, which members see on the Health page and
 * which end up in backups. Scrubbed like a log line, in case a platform or SDK echoed a token.
 */
function describe(error: unknown): string {
  return redactText(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
}

function toStreamState(row: typeof syncState.$inferSelect): StreamState {
  return {
    cursor: row.cursor,
    backfilledFrom: row.backfilledFrom,
    lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
    status: row.status,
    consecutiveFailures: row.consecutiveFailures,
    notBefore: row.notBefore?.toISOString() ?? null,
    lastFullAt: row.lastFullAt?.toISOString() ?? null,
    liveIdsAt: row.liveIdsAt?.toISOString() ?? null,
    liveIdsTriedAt: row.liveIdsTriedAt?.toISOString() ?? null,
  };
}

/**
 * Saves a stream's state, unless the part of the connection's config the stream reads is no
 * longer the one the run read: a remapped source (a sheet's columns) has its state reset by the
 * save, and this run's state describes the old mapping. The connection row is held while saving,
 * so a remap waits or wins.
 */
async function saveState(
  db: Connection,
  s: {
    workspaceId: string;
    connectionId: string;
    config: Record<string, unknown>;
    readBy: (config: Record<string, unknown>) => string;
    stream: string;
    state: StreamState;
    completeThrough?: string;
    // A code sets the last error, null clears it, and an undefined code leaves it as it was.
    lastError?: { code: SyncError | null | undefined; at: Date };
    // Why the stream's live-id pass was held: null clears it, undefined leaves it.
    liveIdsHeld?: string | null;
  },
): Promise<boolean> {
  const { workspaceId, connectionId, stream, state, completeThrough, lastError } = s;
  const at = (iso: string | null) => (iso === null ? null : new Date(iso));
  const code = lastError?.code;
  const values = {
    cursor: state.cursor,
    backfilledFrom: state.backfilledFrom,
    lastSuccessAt: at(state.lastSuccessAt),
    status: state.status,
    consecutiveFailures: state.consecutiveFailures,
    notBefore: at(state.notBefore),
    lastFullAt: at(state.lastFullAt),
    liveIdsAt: at(state.liveIdsAt),
    liveIdsTriedAt: at(state.liveIdsTriedAt),
    ...(s.liveIdsHeld === undefined ? {} : { liveIdsHeld: s.liveIdsHeld }),
    ...(code === undefined
      ? {}
      : { lastError: code, lastErrorAt: code === null ? null : (lastError?.at ?? null) }),
  };
  return db.tenant.withWorkspace(workspaceId, async (tx) => {
    const [now] = await tx
      .select({ config: connections.config })
      .from(connections)
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)))
      .for("share");
    if (!now || s.readBy(now.config) !== s.readBy(s.config)) return false;
    await tx
      .insert(syncState)
      .values({
        workspaceId,
        connectionId,
        stream,
        ...values,
        completeThrough: completeThrough ?? null,
      })
      .onConflictDoUpdate({
        target: [syncState.workspaceId, syncState.connectionId, syncState.stream],
        set: {
          ...values,
          // Left alone unless this run moved it; madeComplete only ever moves it forward.
          ...(completeThrough === undefined ? {} : { completeThrough }),
          updatedAt: new Date(),
        },
      });
    return true;
  });
}
