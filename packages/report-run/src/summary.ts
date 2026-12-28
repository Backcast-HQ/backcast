// `core.ai.summarize` (ADR 0059): a written summary of a published report's values, with the
// workspace's own model, key and monthly limit, checked against a fresh run of the report. Always a
// draft: this returns it to the plugin and does nothing else with it. The web app and the worker
// both offer it. Its own entry, `@backcast/report-run/summary`: it brings the providers' clients.
import {
  aiFetch,
  languageModel,
  PROVIDER_COPY,
  SUMMARY_PROMPT_VERSION,
  writeSummary,
  type FetchFunction,
  type LanguageModel,
  type ModelSettings,
} from "@backcast/ai";
import { createLogger, type Secret } from "@backcast/core";
import {
  finishAiUsage,
  getAiSettings,
  openAiKey,
  openWorkspace,
  PluginRefusedError,
  publishedReportBrand,
  reserveAiUsage,
  type TenantDatabase,
  type Vault,
} from "@backcast/db";
import type { PublishedReportRun, ReportSummary, ReportSummaryRequest } from "@backcast/plugin-api";
import { METRIC_WORDS } from "@backcast/semantic";
import { runPublishedReport } from "./published.ts";
import { atMost, TooManyWaitingError } from "./turns.ts";

/** Each plugin may ask for this many summaries in a workspace in SUMMARY_WINDOW_MS. */
export const SUMMARY_LIMIT = 30;
export const SUMMARY_WINDOW_MS = 10 * 60_000;
export const SUMMARY_WORDS = { min: 20, max: 500, usual: 150 };
export const MAX_SUMMARY_INSTRUCTIONS = 2000;
/** The report's values as JSON, in characters: past this a model reads poorly, at a high price. */
export const MAX_SUMMARY_DATA = 200_000;

/**
 * Summaries this process writes at once, and how many more may wait: a model can take minutes, and
 * the worker has syncs to run beside it.
 */
export const SUMMARIES_AT_ONCE = 2;
export const SUMMARIES_WAITING = 10;
const inTurn = atMost(SUMMARIES_AT_ONCE, SUMMARIES_WAITING);

const log = createLogger({ fields: { task: "report-summary" } });

export interface SummaryDeps {
  tenant: TenantDatabase;
  vault: Vault;
  now: () => Date;
  /** Whether the request it's asked from is an operate-as session. The worker has none. */
  operating?: () => Promise<boolean>;
  /** For tests: the model to write with, instead of the provider's. */
  model?: (settings: ModelSettings, key: Secret | null) => LanguageModel;
  fetch?: FetchFunction;
}

/** Checks what the plugin asked for, and that its data is a run of a report of that brand. */
function checked(request: ReportSummaryRequest) {
  const { workspaceId, brandId, data, instructions } = request;
  const maxWords = request.maxWords ?? SUMMARY_WORDS.usual;
  if (!Number.isInteger(maxWords) || maxWords < SUMMARY_WORDS.min || maxWords > SUMMARY_WORDS.max) {
    throw new RangeError(`maxWords must be ${SUMMARY_WORDS.min} to ${SUMMARY_WORDS.max}`);
  }
  if (
    instructions !== undefined &&
    (typeof instructions !== "string" || instructions.length > MAX_SUMMARY_INSTRUCTIONS)
  ) {
    throw new RangeError(`instructions must be up to ${MAX_SUMMARY_INSTRUCTIONS} characters`);
  }
  const run = data as Partial<PublishedReportRun> | null | undefined;
  if (!run || !Array.isArray(run.tabs) || typeof run.reportId !== "string" || !run.asked) {
    throw new RangeError("data must be what reports.run returned");
  }
  if (run.workspaceId !== workspaceId || run.brand?.id !== brandId) {
    throw new RangeError("data is a report of another workspace or brand");
  }
  // Only what the model needs, in a fixed shape: no ids, and nothing a plugin added beside it.
  const shown = {
    report: run.name,
    brand: { name: run.brand.name, currency: run.brand.currency, time_zone: run.brand.timeZone },
    days: run.range,
    ...(run.compare ? { compared_with: run.compare } : {}),
    pages: run.tabs.map((t) => ({ name: t.name, modules: t.modules })),
  };
  if (JSON.stringify(shown).length > MAX_SUMMARY_DATA) {
    throw new RangeError("data is too large to summarize: run one page of the report (tab)");
  }
  return { run: run as PublishedReportRun, shown, maxWords, instructions };
}

/** A value with its keys in order, so a run that went through a database column still compares. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/** Whether any module the summary was written from isn't, now, exactly as it was. */
function changedSince(run: PublishedReportRun, fresh: PublishedReportRun): boolean {
  const now = new Map(
    fresh.tabs.flatMap((t) =>
      t.modules.map((m) => [`${t.id}/${m.id}`, JSON.stringify(canonical(m))] as const),
    ),
  );
  return run.tabs.some((t) =>
    t.modules.some((m) => now.get(`${t.id}/${m.id}`) !== JSON.stringify(canonical(m))),
  );
}

export async function summarizeReport(
  deps: SummaryDeps,
  plugin: string,
  request: ReportSummaryRequest,
): Promise<ReportSummary> {
  const asked = checked(request);
  if (await deps.operating?.()) {
    throw new PluginRefusedError("this can't be done in a session as a member");
  }
  try {
    return await inTurn(() => write(deps, plugin, request, asked));
  } catch (error) {
    if (error instanceof TooManyWaitingError) return { outcome: "limited", reason: "busy" };
    throw error;
  }
}

async function write(
  { tenant, vault, now, model, fetch }: SummaryDeps,
  plugin: string,
  { workspaceId, brandId }: ReportSummaryRequest,
  { run, shown, maxWords, instructions }: ReturnType<typeof checked>,
): Promise<ReportSummary> {
  // The usage row is written before the model runs, in the transaction that checks the limits, so
  // summaries asked for together count each other.
  const found = await tenant.withWorkspace(workspaceId, async (tx) => {
    await openWorkspace(tx, workspaceId);
    if ((await publishedReportBrand(tx, run.reportId)) !== brandId) {
      throw new RangeError("no published report of this brand has that id");
    }
    const settings = await getAiSettings(tx, workspaceId);
    if (!settings) return "off" as const;
    const { provider, baseUrl } = settings;
    const key = await openAiKey(tx, vault, workspaceId, { provider, baseUrl });
    if (!key && PROVIDER_COPY[provider].needsKey) return "off" as const;
    const reserved = await reserveAiUsage(
      tx,
      workspaceId,
      { plugin, brandId, provider, model: settings.model },
      {
        perPerson: SUMMARY_LIMIT,
        windowMs: SUMMARY_WINDOW_MS,
        monthlyTokens: settings.monthlyTokenLimit,
      },
    );
    return reserved.ok ? { settings, key, usageId: reserved.id } : reserved.reason;
  });
  if (found === "off") return { outcome: "off" };
  if (found === "rate_limited" || found === "over_limit") {
    return { outcome: "limited", reason: found === "rate_limited" ? "rate" : "monthly_tokens" };
  }
  const { settings, key, usageId } = found;
  const written = await writeSummary({
    // No transaction is open from here until the check, which opens its own.
    model: model ? model(settings, key) : languageModel(settings, key, fetch ?? aiFetch()),
    data: shown,
    maxWords,
    ...(instructions === undefined ? {} : { instructions }),
    recheck: async () => {
      const fresh = await runPublishedReport(
        tenant,
        { workspaceId, reportId: run.reportId, ...run.asked },
        now(),
      );
      return {
        results: fresh.tabs.map((t) => t.modules),
        stale: fresh.version !== run.version || changedSince(run, fresh),
      };
    },
    metricWords: METRIC_WORDS,
    // The class alone: a query's error can carry the data.
    report: (error) =>
      log.warn("a summary couldn't be checked", {
        error: error instanceof Error ? error.name : "unknown",
      }),
  });
  const { inputTokens, outputTokens } = written.usage;
  await tenant.withWorkspace(workspaceId, (tx) =>
    finishAiUsage(tx, workspaceId, usageId, {
      inputTokens,
      outputTokens,
      tools: [],
      numbersChecked: written.check?.checked ?? 0,
      numbersFlagged: written.check?.flagged.length ?? 0,
      outcome: written.outcome,
    }),
  );
  const used = { model: settings.model, tokens: { input: inputTokens, output: outputTokens } };
  if (written.outcome !== "answered" || !written.check) {
    return {
      outcome: "failed",
      message:
        written.error?.message ??
        "The model gave no summary. Try again, or with one page of the report.",
      ...used,
    };
  }
  const { checked: count, flagged, stale } = written.check;
  return {
    outcome: "written",
    draft: true,
    text: written.text,
    untraced: flagged.map(({ text, start, end }) => ({ text, start, end })),
    numbers: count,
    stale,
    prompt: SUMMARY_PROMPT_VERSION,
    ...used,
  };
}
