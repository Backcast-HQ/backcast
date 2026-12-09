// FX reference rates (ADR 0002): a scheduled job fetches the ECB's euro rates and writes one row
// per currency per calendar day to wh.fx_rates, through a named task as backcast_system. The request
// carries nothing about the deployment or its data. BACKCAST_FX=off turns it off, for a deployment
// without internet access or one that loads its own rates.
import { jobs, sendJob, workJob, type SystemDatabase } from "@backcast/db";
import {
  ECB_HISTORY_URL,
  ECB_RECENT_URL,
  ECB_SOURCE,
  fillDays,
  parseEcbRates,
} from "@backcast/warehouse";
import type { PgBoss } from "pg-boss";

/** UTC: after the ECB publishes (around 16:00 Frankfurt time), and once more later. */
export const FX_CRON = "30 15,21 * * *";
/** How far back the first run fills. */
export const FX_HISTORY_FROM = "2015-01-01";
/** The recent file covers 90 publishing days; past this many calendar days, refetch history. */
const RECENT_COVERS_DAYS = 80;
const FETCH_TIMEOUT_MS = 60_000;
/** The full history is a few MB; anything far larger isn't the ECB's file. */
const MAX_BYTES = 32 * 1024 * 1024;

export interface FxDeps {
  boss: PgBoss;
  system: Pick<SystemDatabase, "fxRatesThrough" | "saveFxRates">;
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
  };
  fetch?: typeof fetch;
  now?: () => Date;
}

/** Whether BACKCAST_FX turns the FX job on. On unless set to off. */
export function fxEnabled(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "on") return true;
  if (value === "off") return false;
  throw new Error(`BACKCAST_FX must be "on" or "off", not "${value}"`);
}

const DAY_MS = 86_400_000;
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => toDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/** Registers the job, schedules it, and queues a run now if the rates are behind. */
export async function startFx(deps: FxDeps): Promise<void> {
  const { boss } = deps;
  await boss.createQueue(jobs.fxRefresh.name, {
    policy: "exclusive",
    retryLimit: 5,
    retryDelay: 300,
    retryBackoff: true,
    expireInSeconds: 10 * 60,
  });
  await workJob(boss, jobs.fxRefresh, async (_payload, { signal }) => {
    await refreshFx(deps, signal);
  });
  await boss.schedule(jobs.fxRefresh.name, FX_CRON);
  const today = toDay((deps.now?.() ?? new Date()).getTime());
  const through = await deps.system.fxRatesThrough(ECB_SOURCE);
  if (through === null || through < addDays(today, -1)) {
    await sendJob(boss, jobs.fxRefresh, {});
  }
}

/**
 * Fetches the ECB's rates and writes every calendar day through today. The first run, or one
 * after a long gap, reads the full history from FX_HISTORY_FROM; later runs read the last 90
 * publishing days, which also picks up the ECB's rare corrections. Returns rows written.
 */
export async function refreshFx(deps: FxDeps, signal: AbortSignal): Promise<number> {
  const today = toDay((deps.now?.() ?? new Date()).getTime());
  const through = await deps.system.fxRatesThrough(ECB_SOURCE);
  const recent = through !== null && through >= addDays(today, -RECENT_COVERS_DAYS);
  const xml = await download(
    deps.fetch ?? fetch,
    recent ? ECB_RECENT_URL : ECB_HISTORY_URL,
    signal,
  );
  const published = parseEcbRates(xml);
  // A recent file rewrites only the days it covers; history fills from FX_HISTORY_FROM.
  const first = published.reduce((min, r) => (r.date < min ? r.date : min), today);
  const from = recent ? first : FX_HISTORY_FROM;
  const rows = fillDays(published, from, today);
  const written = await deps.system.saveFxRates(rows);
  deps.log.info("fx rates updated", { from, through: today, rows: written });
  return written;
}

async function download(fetchFn: typeof fetch, url: string, signal: AbortSignal): Promise<string> {
  const response = await fetchFn(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    headers: { "user-agent": "Backcast", accept: "application/xml, text/xml" },
  });
  if (!response.ok) {
    await response.body?.cancel(); // free the connection
    throw new Error(`ECB rates: HTTP ${response.status}`);
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("ECB rates: file too large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("ECB rates: empty response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("ECB rates: file too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
