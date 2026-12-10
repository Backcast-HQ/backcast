// The worker checks its configuration and the database, then starts the job runner (pg-boss,
// ADR 0008), which runs maintenance and schedules, the daily FX rates, the demo load when asked
// for, and connector syncs through the fair dispatcher once any connector is registered.
import * as Sentry from "@sentry/node";
import { createLogger, errorReportingOptions } from "@backcast/core";
import {
  connect,
  envMasterKeyring,
  jobQueue,
  ping,
  queueBackfill,
  systemDatabase,
  Vault,
  type SystemDatabase,
} from "@backcast/db";
import { demoLoaded, loadDemo } from "@backcast/demo";
import { canSendEmail, sendEmail } from "@backcast/core/email";
import { resolveHostServices, startHostKeyring, type HostServices } from "@backcast/plugin-api";
import { plugins } from "@backcast/plugins";
import { connectors } from "./connectors.ts";
import { startConnectionPurges } from "./connection-purge.ts";
import { startConnectionAlerts } from "./connection-alerts.ts";
import { addDays, RECENT_DAYS } from "@backcast/goals";
import { discoverAfterSync } from "./discover.ts";
import { demoEnabled, startDemo } from "./demo.ts";
import { runBackfill } from "./backfill-job.ts";
import { startSyncs } from "./dispatch.ts";
import { fxEnabled, startFx } from "./fx.ts";
import { startQueryLogSweep } from "./query-logs.ts";
import { ShopifyUnansweredError, startShopRedactions } from "./shop-redact.ts";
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
let vault: Vault;
let workspaceAccess: HostServices["workspaceAccess"];
try {
  // Two plugins setting the same host service stops the worker here, as it stops the web app.
  const services = resolveHostServices(plugins);
  workspaceAccess = services.workspaceAccess;
  // Fail at boot, not at the first sync, if the master key is missing or malformed. A plugin may
  // supply the keyring instead (the masterKeyring host service).
  vault = new Vault(
    services.masterKeyring ? await startHostKeyring(services.masterKeyring) : envMasterKeyring(),
  );
  demo = demoEnabled(process.env.BACKCAST_DEMO);
  fx = fxEnabled(process.env.BACKCAST_FX);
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
const db = connect(url, { max: 10 });
const system: SystemDatabase | undefined = systemUrl ? systemDatabase(systemUrl) : undefined;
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
// Run with or without the system role; only their sweep needs it.
try {
  await startShopRedactions({ boss, db, vault, system, log });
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
    // A host's read-only workspaces get no scheduled syncs (plugin-api: workspaceAccess).
    readOnly: workspaceAccess
      ? async (workspace) => (await workspaceAccess(workspace)).mode === "read_only"
      : undefined,
    sync: async ({ signal: jobSignal, from, to, ...req }) => {
      const deps = { db, vault, connectors, log };
      // One deadline for the whole job, inside its pg-boss expiry; pg-boss aborts the job's
      // signal itself when the job expires or the worker stops.
      const signal = AbortSignal.any([jobSignal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]);
      let history = false;
      if (from !== undefined && to !== undefined) {
        // A range a person asked for, in pieces; what time cut off is queued again.
        const done = await runBackfill({ from, to }, signal, (range) =>
          syncConnection(deps, { ...req, mode: "backfill", range, signal }),
        );
        log.info("backfill finished", { ...req, from, to, ...done });
        if (done.left) {
          try {
            const queued = await queueBackfill(boss, { ...req, ...done.left });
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
    },
  });
  log.info("sync dispatcher started", { connectors: [...connectors.keys()] });
}
if (demo) {
  try {
    await startDemo({ boss, db, log, isLoaded: demoLoaded, load: loadDemo });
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
      for (const pool of [db, system]) {
        try {
          await pool?.close();
        } catch (error) {
          code = 1;
          log.error("database pool did not close cleanly", { error });
          Sentry.captureException(error);
        }
      }
      if (code !== 0) await Sentry.flush(2000);
      process.exit(code);
    })();
  });
}
