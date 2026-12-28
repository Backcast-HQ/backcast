// The worker checks its configuration and the database, then starts the job runner (pg-boss,
// ADR 0008), which runs maintenance and schedules, the daily FX rates, the demo load when asked
// for, and connector syncs through the fair dispatcher once any connector is registered.
import * as Sentry from "@sentry/node";
import {
  createLogger,
  errorReportingOptions,
  retentionOn,
  retentionSettings,
  retentionWarnings,
  type RetentionSettings,
} from "@backcast/core";
import {
  advisoryLock,
  auditGate,
  auditServices,
  connect,
  customHostMatcher,
  ssoServices,
  DEMO_LOAD_LOCK_KEY,
  envMasterKeyring,
  finishSyncRun,
  jobs,
  jobQueue,
  ping,
  queueBackfill,
  RETENTION_LOCK_KEY,
  startSyncRun,
  systemDatabase,
  Vault,
  pluginMailServices,
  pluginShareLinkServices,
  workspaceDeletionServices,
  type MasterKeyring,
  type SystemDatabase,
} from "@backcast/db";
import { aiEgressPolicy } from "@backcast/ai/egress";
import { egressWarnings } from "@backcast/connectors-sdk/egress";
import { demoLoaded, loadDemo } from "@backcast/demo";
import { canSendEmail, sendEmail } from "@backcast/core/email";
import { updateCheckEnabled } from "@backcast/core/updates";
import {
  askAuditLog,
  askWithin,
  CUSTOM_HOST_TIMEOUT_MS,
  resolveHostServices,
  startHostKeyring,
  startPlugins,
  type HostServices,
  type HostWorkspace,
} from "@backcast/plugin-api";
import { plugins } from "@backcast/plugins";
import { connectors } from "./connectors.ts";
import { warnDataKeysOffMasterKey } from "./master-key-check.ts";
import { startConnectionPurges } from "./connection-purge.ts";
import { startWorkspacePurges } from "./workspace-purge.ts";
import { startConnectionAlerts } from "./connection-alerts.ts";
import { addDays, RECENT_DAYS } from "@backcast/goals";
import { brandServices } from "@backcast/semantic";
import { discoverAfterSync } from "./discover.ts";
import { DEMO_QUEUE_OPTIONS, demoEnabled, startDemo } from "./demo.ts";
import { runBackfill } from "./backfill-job.ts";
import { PER_WORKER, startSyncs } from "./dispatch.ts";
import { fxEnabled, startFx } from "./fx.ts";
import { workerAi, workerReports } from "./plugin-reports.ts";
import { startOperateAsSweep, workerOperateAs } from "./operate-as.ts";
import { startQueryLogSweep } from "./query-logs.ts";
import { startUpdateCheck, stopUpdateCheck } from "./update-check.ts";
import { RETENTION_LOCK_WAIT_MS, startRetention, SYNC_RETENTION_WAIT_MS } from "./retention.ts";
import { ShopifyUnansweredError, startShopRedactions } from "./shop-redact.ts";
import { concurrencyById } from "./sync-concurrency.ts";
import { DEFAULT_TIMEOUT_MS, syncConnection } from "./sync.ts";

const log = createLogger({ fields: { service: "worker" } });

// Error reporting is off unless SENTRY_DSN is set; events are scrubbed of credentials first.
const reporting = errorReportingOptions();
if (reporting) Sentry.init(reporting);

const url = process.env.DATABASE_URL;
if (!url) {
  log.error("DATABASE_URL is not set");
  process.exit(1);
}

// Only named tasks cross workspaces or write reference data, as backcast_system (ADR 0001).
const systemUrl = process.env.DATABASE_SYSTEM_URL;
let demo = false;
let fx = false;
let updateCheck = false;
let retention: RetentionSettings = { rawMonths: null, whMonths: null };
let keyring: MasterKeyring;
let vault: Vault;
let workspaceAccess: HostServices["workspaceAccess"];
let onOperateAs: HostServices["onOperateAs"];
let allowOperateAsWrite: HostServices["allowOperateAsWrite"];
let auditHook: HostServices["auditLog"];
let syncConcurrency: HostServices["syncConcurrency"];
let customHost: HostServices["customHost"];
let customOrigin: HostServices["customOrigin"];
try {
  // Two plugins setting the same host service stops the worker here, as it stops the web app.
  const services = resolveHostServices(plugins);
  workspaceAccess = services.workspaceAccess;
  onOperateAs = services.onOperateAs;
  allowOperateAsWrite = services.allowOperateAsWrite;
  auditHook = services.auditLog;
  syncConcurrency = services.syncConcurrency;
  customHost = services.customHost;
  customOrigin = services.customOrigin;
  // Fail at boot, not at the first sync, if the master key is missing or malformed. A plugin may
  // supply the keyring instead (the masterKeyring host service).
  keyring = services.masterKeyring
    ? await startHostKeyring(services.masterKeyring)
    : envMasterKeyring();
  vault = new Vault(keyring);
  demo = demoEnabled(process.env.BACKCAST_DEMO);
  fx = fxEnabled(process.env.BACKCAST_FX);
  updateCheck = updateCheckEnabled(process.env.BACKCAST_UPDATE_CHECK);
  // A retention setting under 13 months, or not a number, stops the worker (ADR 0025).
  retention = retentionSettings(process.env);
  for (const warning of retentionWarnings(retention)) log.warn(warning);
  // So does a BACKCAST_EGRESS_ALLOW entry that isn't an address or range, or an e2e flag that
  // bypasses the connectors' address guard on in production (ADR 0040).
  for (const warning of egressWarnings(process.env)) log.warn(warning);
  // And a BACKCAST_AI_EGRESS_ALLOW entry that isn't a host:port, address or range (ADR 0024), as in
  // the web app: a summary asked for here calls the workspace's model.
  aiEgressPolicy(process.env);
  // Loads clip to the settings whenever they're set, so the job that drops must run too: it needs
  // backcast_system, the only role that may drop a month.
  if (retentionOn(retention) && !systemUrl) {
    throw new Error(
      "BACKCAST_RAW_RETENTION_MONTHS or BACKCAST_WH_RETENTION_MONTHS is set, but DATABASE_SYSTEM_URL is not: data retention needs it",
    );
  }
  await ping(url);
} catch (error) {
  log.error("startup failed", { error });
  Sentry.captureException(error);
  await Sentry.flush(2000);
  process.exit(1);
}

// One worker runs pg-boss's maintenance (expiry, retention, retries) and cron schedules.
const boss = jobQueue(url, {
  supervise: true,
  schedule: true,
  // pg-boss stores only the error's class; the full error goes to the log and Sentry.
  onJobError: (job, error) => {
    // Waiting out a Shopify outage is expected, and retried: not an error to report.
    if (error instanceof ShopifyUnansweredError) {
      log.warn("job will be tried again", { job, error });
      return;
    }
    log.error("job failed", { job, error });
    Sentry.captureException(error);
  },
});
boss.on("error", (error) => {
  log.error("job runner error", { error });
  Sentry.captureException(error);
});
try {
  await boss.start();
} catch (error) {
  // Most often the jobs schema is missing or behind: run `backcast migrate` first.
  log.error("job runner failed to start; has `backcast migrate up` run?", { error });
  Sentry.captureException(error);
  await Sentry.flush(2000);
  process.exit(1);
}
log.info("job runner started");

// Jobs reach tenant data through this pool, always inside withWorkspace.
// Pools and locks log through the worker's logger, so a dropped connection says it's the worker's.
const db = connect(url, { max: 10, log });
const system: SystemDatabase | undefined = systemUrl
  ? systemDatabase(systemUrl, { log })
  : undefined;
// Whether a workspace keeps an audit log (ADR 0061), asked before a transaction that would write it.
const askAudit = auditHook;
const audit = auditGate({
  ask: askAudit ? (workspace) => askAuditLog(askAudit, workspace) : undefined,
  onError: (error) =>
    log.warn("the host's auditLog service failed", {
      error: error instanceof Error ? error.name : "unknown",
    }),
  tenant: () => db.tenant,
});
// A workspace's custom domain (ADR 0063), for links in email.
const askHost = customHost;
const askOrigin = customOrigin;
const customHosts = askHost
  ? customHostMatcher({
      ask: (host) => askWithin("customHost", CUSTOM_HOST_TIMEOUT_MS, () => askHost(host)),
      askOrigin:
        askOrigin &&
        ((workspace) =>
          askWithin("customOrigin", CUSTOM_HOST_TIMEOUT_MS, () => askOrigin(workspace))),
      tenant: () => db.tenant,
      onError: (error) =>
        log.warn("the host's custom domains service failed", {
          error: error instanceof Error ? error.name : "unknown",
        }),
    })
  : undefined;
// After a master key rotation, say if `backcast rewrap-keys` hasn't moved every data key yet.
if (system) await warnDataKeysOffMasterKey({ system, currentId: keyring.currentId, log });
/** The host's answer on a workspace's access, for a plugin's changes: a failure is full access. */
const readOnly = async (workspace: HostWorkspace): Promise<boolean> => {
  try {
    return (await workspaceAccess?.(workspace))?.mode === "read_only";
  } catch (error) {
    log.warn("workspaceAccess failed; allowing a plugin's change", {
      workspace: workspace.id,
      error: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
};
const SUPPORT_WEB_ONLY =
  "support actions are offered in the web app's process only, not the worker's";
const originFor = async (id: string) => (await customHosts?.originFor(id)) ?? null;
// Each plugin's start, with services bound to it (ADR 0019): the app role, one workspace at a time.
startPlugins(
  plugins,
  (plugin) => ({
    // Reports from its templates, and published ones (ADR 0059).
    reports: workerReports(db.tenant, plugin.name, audit.system),
    // A checked draft of a report's summary (ADR 0059).
    ai: workerAi({ tenant: db.tenant, vault }, plugin.name),
    // Links to published reports, recorded as this plugin's (ADR 0059).
    shareLinks: pluginShareLinkServices(
      {
        tenant: db.tenant,
        vault: () => vault,
        system: () => system,
        audit: audit.system,
        originFor,
        readOnly,
      },
      plugin.name,
    ),
    // Sessions as a member (ADR 0030), started and ended here as in the web app.
    sessions: workerOperateAs(plugin.name, {
      system,
      tenant: db.tenant,
      hook: onOperateAs,
      audit: audit.system,
      ...(allowOperateAsWrite ? { allowWrite: allowOperateAsWrite } : {}),
      log,
    }),
    // Support actions send what the web app sends, through its auth server and limits.
    support: {
      resendVerification: () => Promise.reject(new Error(SUPPORT_WEB_ONLY)),
      resendInvitation: () => Promise.reject(new Error(SUPPORT_WEB_ONLY)),
    },
    // Deleting a workspace for the host (ADR 0039), as backcast_system.
    workspaces: workspaceDeletionServices(() => system),
    // The audit log (ADR 0061): read under RLS, pruned as backcast_system.
    audit: auditServices(
      () => db.tenant,
      () => system,
    ),
    // Workspaces' identity providers (ADR 0064), as backcast_system.
    sso: ssoServices(() => system, audit.system, plugin.name),
    // Email through the core's setup, as backcast_system.
    mail: pluginMailServices(
      {
        system: () => system,
        canSend: canSendEmail,
        send: sendEmail,
        outside: () => ({ tenant: db.tenant, vault }),
        originFor,
        readOnly,
        onError: (error) =>
          log.warn("a plugin's email failed", {
            error: error instanceof Error ? error.name : "unknown",
          }),
      },
      plugin.name,
    ),
    // Many brands at once (ADR 0062), as the app role and the member named.
    ...brandServices({
      tenant: db.tenant,
      onError: (error) =>
        log.warn("a brand couldn't be read for a plugin", {
          error: error instanceof Error ? error.name : "unknown",
        }),
    }),
  }),
  (plugin, error) => log.error("a plugin's start failed", { plugin: plugin.name, error }),
);
// With retention on, warehouse writes (syncs, the demo load) hold the retention lock shared, each
// on a connection of its own, so the daily job never drops a month one is writing (ADR 0025).
const writeLock = retentionOn(retention)
  ? advisoryLock(url, RETENTION_LOCK_KEY, {
      shared: true,
      connections: PER_WORKER + 1,
      timeoutMs: SYNC_RETENTION_WAIT_MS,
      log,
    })
  : undefined;
const writing = <T>(fn: () => Promise<T>): Promise<T> => (writeLock ? writeLock.run(fn) : fn());
const retentionLock =
  systemUrl && retentionOn(retention)
    ? advisoryLock(systemUrl, RETENTION_LOCK_KEY, { timeoutMs: RETENTION_LOCK_WAIT_MS, log })
    : undefined;
try {
  if (system && retentionLock) {
    await startRetention({ boss, settings: retention, system, lock: retentionLock, log });
    log.info("data retention is on", { ...retention });
  } else {
    // Off: take away a schedule an earlier start may have left.
    await boss.unschedule(jobs.warehouseRetention.name);
  }
} catch (error) {
  log.error("could not start the data retention job", { error });
  Sentry.captureException(error);
}
if (!fx) {
  log.info("fx rates are off (BACKCAST_FX=off)");
} else if (!system) {
  log.warn("fx rates are off: DATABASE_SYSTEM_URL is not set");
} else {
  try {
    await startFx({ boss, system, log });
  } catch (error) {
    log.error("could not start the fx rates job", { error });
    Sentry.captureException(error);
  }
}
if (!updateCheck) {
  log.info("update check is off (BACKCAST_UPDATE_CHECK=off)");
  try {
    await stopUpdateCheck(boss);
  } catch (error) {
    log.warn("could not take away the update check's schedule", { error });
  }
} else if (!system) {
  log.warn("update check is off: DATABASE_SYSTEM_URL is not set");
} else {
  // Asks GitHub's public releases API daily, sending nothing about this install.
  try {
    await startUpdateCheck({
      boss,
      system,
      log,
      running: process.env.BACKCAST_VERSION,
      canSend: canSendEmail,
      mail: sendEmail,
    });
  } catch (error) {
    log.warn("could not start the update check", { error });
  }
}
if (system) {
  try {
    await startQueryLogSweep({ boss, system, log });
  } catch (error) {
    log.error("could not start the query log sweep", { error });
    Sentry.captureException(error);
  }
} else {
  log.warn("query logs aren't swept: DATABASE_SYSTEM_URL is not set");
}
// Sessions as a member (ADR 0030): end the ones that ran out, and tell the host.
if (system) {
  try {
    await startOperateAsSweep({ boss, system, hook: onOperateAs, log });
  } catch (error) {
    log.error("could not start the operate-as sweep", { error });
    Sentry.captureException(error);
  }
}
// Run with or without the system role; only their sweep needs it.
try {
  await startShopRedactions({ boss, db, vault, system, log, audit: audit.system });
} catch (error) {
  log.error("could not start Shopify shop/redact jobs", { error });
  Sentry.captureException(error);
}
try {
  await startConnectionPurges({ boss, db, system, log });
} catch (error) {
  log.error("could not start the removed connection purge jobs", { error });
  Sentry.captureException(error);
}
// Deleting workspaces (ADR 0039): their emails, and the purge once their time has come.
if (system) {
  try {
    await startWorkspacePurges({ boss, db, system, log, canSend: canSendEmail, mail: sendEmail });
  } catch (error) {
    log.error("could not start the workspace purge jobs", { error });
    Sentry.captureException(error);
  }
} else {
  log.warn("workspaces aren't deleted: DATABASE_SYSTEM_URL is not set");
}
if (connectors.size === 0) {
  log.info("no connectors registered; syncs are off");
} else if (!system) {
  // Development without the system role: the worker still runs the demo and its other jobs.
  log.warn("DATABASE_SYSTEM_URL is not set; syncs are off");
} else {
  // Owners and admins hear when a connection goes down and when it recovers. A failure here never
  // fails a sync.
  let checkConnection:
    ((ids: { workspaceId: string; connectionId: string }) => Promise<number>) | null = null;
  try {
    checkConnection = await startConnectionAlerts({
      boss,
      db,
      system,
      log,
      canSend: canSendEmail,
      mail: sendEmail,
      platform: (provider) => connectors.get(provider)?.name ?? provider,
      originFor,
    });
  } catch (error) {
    log.error("could not start connection alerts", { error });
    Sentry.captureException(error);
  }
  const checkAlerts = async (ids: { workspaceId: string; connectionId: string }) => {
    try {
      await checkConnection?.(ids);
    } catch (error) {
      log.error("connection alert check failed", { ...ids, error });
      Sentry.captureException(error);
    }
  };
  await startSyncs({
    boss,
    system,
    providers: [...connectors.keys()],
    log,
    // Each run, for a host's syncJobs: started and finished inside its workspace, as the app.
    runs: {
      start: (run) => startSyncRun(db.tenant, run),
      finish: (run) => finishSyncRun(db.tenant, run),
    },
    // A host's read-only workspaces get no scheduled syncs (plugin-api: workspaceAccess).
    readOnly: workspaceAccess
      ? async (workspace) => (await workspaceAccess(workspace)).mode === "read_only"
      : undefined,
    syncConcurrency,
    // Held shared for the whole run, when retention is on, so the daily job waits for it. One
    // deadline for the whole job, the wait for that lock included, inside its pg-boss expiry;
    // pg-boss aborts the job's signal itself when the job expires or the worker stops.
    sync: (job) => {
      const signal = AbortSignal.any([job.signal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]);
      return writing(async () => {
        const { signal: _jobSignal, from, to, ...req } = job;
        const deps = { db, vault, connectors, log };
        let history = false;
        if (from !== undefined && to !== undefined) {
          // A range a person asked for, in pieces; what time cut off is queued again.
          const done = await runBackfill({ from, to }, signal, (range) =>
            syncConnection(deps, { ...req, mode: "backfill", range, signal }),
          );
          log.info("backfill finished", { ...req, from, to, ...done });
          if (done.left) {
            try {
              const queued = await queueBackfill(
                boss,
                { ...req, ...done.left },
                await concurrencyById({ tenant: db.tenant, syncConcurrency, log }, req.workspaceId),
              );
              // One sync or backfill waits per connection; when a sync already holds that place,
              // the rest isn't queued, and is said here so it can be asked for again.
              if (!queued) {
                log.warn("rest of a backfill not queued: a sync is waiting", {
                  ...req,
                  ...done.left,
                });
              }
            } catch (error) {
              log.warn("could not queue the rest of a backfill", { ...req, ...done.left, error });
            }
          }
          history = done.rows > 0;
        } else {
          // Recent days first, then a chunk of history until the backfill is done.
          const incremental = await syncConnection(deps, { ...req, mode: "incremental", signal });
          if (incremental.skipped !== undefined) {
            log.info("sync skipped", { ...req, reason: incremental.skipped });
            await checkAlerts(req);
            return;
          }
          // A failing connection isn't read twice, nor its failures counted twice.
          if (incremental.streams.every((s) => s.status === "ok")) {
            const backfill = await syncConnection(deps, { ...req, mode: "backfill", signal });
            history = backfill.skipped === undefined && backfill.streams.some((s) => s.rows > 0);
          }
        }
        await checkAlerts(req);
        // Past the job's deadline its singleton is gone: another sync of this connection may start.
        if (signal.aborted) return;
        // New campaigns and flows become efforts. A failure here never fails the sync.
        try {
          // Yesterday in UTC is complete everywhere a brand reports from but the far west of the
          // Pacific, where it's the day before; a day early only delays an end date by one.
          const through = addDays(new Date().toISOString().slice(0, 10), -1);
          // A backfill that landed rows may have brought older campaigns: read the whole history.
          const found = await discoverAfterSync(db, req, {
            through,
            ...(history ? {} : { since: addDays(through, -RECENT_DAYS) }),
          });
          if ("created" in found && found.created + found.refreshed > 0) {
            log.info("efforts discovered", { ...req, ...found });
          }
        } catch (error) {
          log.error("effort discovery failed", { ...req, error });
          Sentry.captureException(error);
        }
      });
    },
  });
  log.info("sync dispatcher started", { connectors: [...connectors.keys()] });
}
// A retry of the demo load waits here, up to the job's expiry, for a load still running.
const demoLock = demo
  ? advisoryLock(url, DEMO_LOAD_LOCK_KEY, {
      timeoutMs: DEMO_QUEUE_OPTIONS.expireInSeconds * 1000,
      log,
    })
  : undefined;
if (demoLock) {
  try {
    await startDemo({
      boss,
      db,
      log,
      lock: demoLock,
      isLoaded: demoLoaded,
      load: (conn, opts) => writing(() => loadDemo(conn, opts)),
    });
  } catch (error) {
    log.error("could not queue the demo load", { error });
    Sentry.captureException(error);
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log.info(`${signal}, stopping`);
    // Let running jobs finish for up to 25 seconds; docker/compose.yml waits 30 before SIGKILL.
    void (async () => {
      let code = 0;
      try {
        await boss.stop({ graceful: true, timeout: 25_000, close: true });
      } catch (error) {
        code = 1;
        log.error("job runner did not stop cleanly", { error });
        Sentry.captureException(error);
      }
      for (const pool of [db, system, writeLock, retentionLock]) {
        try {
          await pool?.close();
        } catch (error) {
          code = 1;
          log.error("database pool did not close cleanly", { error });
          Sentry.captureException(error);
        }
      }
      // A demo retry still waiting for the lock holds its connection until the wait ends, which
      // closing doesn't cut short. Exiting does: Postgres ends the session, and the wait with it.
      await Promise.race([
        demoLock?.close().catch(() => {}),
        new Promise((r) => setTimeout(r, 2000).unref()),
      ]);
      if (code !== 0) await Sentry.flush(2000);
      process.exit(code);
    })();
  });
}
