// What each read tool answers for a reader (ADR 0021): an API key on the MCP server, or a person
// on one brand in the in-app assistant (ADR 0024). Everything runs in the reader's workspace under
// RLS, through the semantic layer and the db and goals helpers, and obeys the reader's scope as
// /v1/query does: one brand for a brand-scoped reader, and targets only as the reader may see them.
// Each function returns the tool's output, or an ApiError body for the caller to send.
import type {
  ApiError,
  ListBrandsOutput,
  ListDimensionsInput,
  ListDimensionsOutput,
  ListEffortsInput,
  ListEffortsOutput,
  ListEngagementsInput,
  ListEngagementsOutput,
  ListMetricsInput,
  ListMetricsOutput,
  SyncStatusInput,
  SyncStatusOutput,
  TargetPacingInput,
  TargetPacingOutput,
  ToolMetric,
  ToolTarget,
} from "@backcast/core";
import {
  getBrand,
  listBrandConnections,
  listBrandFields,
  listBrands,
  type BrandSummary,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import {
  listEfforts,
  listEngagements,
  listTargets,
  listTargetVersions,
  type TargetVersion,
} from "@backcast/goals";
import {
  customMetricSources,
  isRate,
  LISTED_METRICS,
  trimDecimal,
  type MetricDefinition,
} from "@backcast/semantic";
import { appNow } from "../clock.ts";
import { completeThrough, connectionKind, lastError, lastSynced } from "../connections.ts";
import { todayIn } from "../overview.ts";
import { loadTargetProgress, type ProgressView } from "../target-progress.ts";

/**
 * Who a tool answers for: an API key on the MCP server (keyReader), or a person reading one brand
 * in the assistant. `brandId` null reads every brand in the workspace.
 */
export interface ToolReader {
  workspaceId: string;
  brandId: string | null;
  /** Which targets it may see (ADR 0011). */
  targets: "internal" | "shared";
}

export interface ToolDeps {
  db: Connection;
  /** The current time, for tests. Default: appNow. */
  now?: () => Date;
}

export type ToolOutcome<T> = { ok: true; result: T } | { ok: false; error: ApiError };

const ok = <T>(result: T): ToolOutcome<T> => ({ ok: true, result });
const refuse = <T>(code: ApiError["error"]["code"], message: string): ToolOutcome<T> => ({
  ok: false,
  error: { error: { code, message } },
});

/** The default number of efforts list_efforts gives. */
export const DEFAULT_EFFORTS = 100;

/**
 * Runs `read` for one brand the reader may read, in its workspace. A brand-scoped reader naming
 * another brand is `forbidden`, as in /v1/query; a brand that isn't in the workspace, or is
 * archived, is `not_found`.
 */
async function forBrand<T>(
  deps: ToolDeps,
  reader: ToolReader,
  brandId: string,
  read: (tx: ScopedTx, brand: BrandSummary) => Promise<T>,
): Promise<ToolOutcome<T>> {
  // Ids compare case-blind: the schema accepts either case, Postgres returns lowercase.
  if (reader.brandId !== null && reader.brandId.toLowerCase() !== brandId.toLowerCase()) {
    return refuse("forbidden", "This key can only read its own brand.");
  }
  return deps.db.tenant.withWorkspace(reader.workspaceId, async (tx) => {
    const brand = await getBrand(tx, brandId.toLowerCase());
    if (!brand) return refuse<T>("not_found", "No such brand for this key.");
    return ok(await read(tx, brand));
  });
}

export async function listBrandsTool(
  deps: ToolDeps,
  reader: ToolReader,
): Promise<ToolOutcome<ListBrandsOutput>> {
  const brands = await deps.db.tenant.withWorkspace(reader.workspaceId, async (tx) => {
    if (reader.brandId === null) return listBrands(tx);
    const brand = await getBrand(tx, reader.brandId);
    return brand ? [brand] : [];
  });
  return ok({
    brands: brands.map((b) => ({
      id: b.id,
      name: b.name,
      currency: b.reportingCurrency,
      time_zone: b.reportingTimeZone,
      business_type: b.businessType,
    })),
  });
}

/** A catalog definition as the tool lists it. */
export function toolMetric(m: MetricDefinition): ToolMetric {
  const base = { key: m.key, label: m.label, unit: m.unit, direction: m.direction };
  return isRate(m)
    ? {
        ...base,
        aggregation: "ratio",
        numerator: m.numerator,
        denominator: m.denominator,
        multiplier: m.multiplier,
        ...(m.approximate ? { approximate: true } : {}),
      }
    : { ...base, aggregation: m.aggregation, additive: m.additive };
}

export async function listMetricsTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: ListMetricsInput,
): Promise<ToolOutcome<ListMetricsOutput>> {
  const metrics = LISTED_METRICS.map(toolMetric);
  if (input.brand_id === undefined) return ok({ metrics });
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => ({
    metrics,
    // What a query reads, as its meta.custom_metrics says: connections in reports only.
    custom_metrics: (await customMetricSources(tx, brand.id)).flatMap(({ metric, connections }) => {
      const feeding = connections.filter((c) => c.inReports);
      return feeding.length
        ? [{ metric, connections: feeding.map(({ id, name, header }) => ({ id, name, header })) }]
        : [];
    }),
  }));
}

export function listDimensionsTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: ListDimensionsInput,
): Promise<ToolOutcome<ListDimensionsOutput>> {
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => ({
    // Only the enabled ones: a query refuses the others.
    dimensions: (await listBrandFields(tx, brand.id))
      .filter((f) => f.enabled)
      .map((f) => ({ key: f.key, label: f.label, source: f.source })),
  }));
}

/** A target's progress as the tool gives it. */
export function toolPacing(view: ProgressView | undefined): ToolTarget["pacing"] {
  if (!view) return { measured: false, reason: "no_span" };
  if (view.kind === "unmeasured") {
    if (view.reason === "source_required") {
      return { measured: false, reason: view.reason, sources: view.sources };
    }
    return view.reason === "data_retention"
      ? {
          measured: false,
          reason: view.reason,
          retention_months: view.months,
          removed_before: view.removedBefore,
        }
      : { measured: false, reason: view.reason };
  }
  return {
    measured: true,
    from: view.span.from,
    to: view.span.to,
    ongoing: view.span.ongoing === true,
    measured_through: view.measured?.to ?? null,
    actual: view.actual,
    target: trimDecimal(view.value),
    status: view.progress.status,
    share: view.progress.share,
    expected: view.progress.expected,
    elapsed: view.progress.elapsed,
  };
}

/**
 * The brand's targets on its active engagements and active efforts, each with its value today and
 * how it's pacing, as the semantic layer measures it. A key that reads shared targets only never
 * receives an internal one, or its history (ADR 0011): listTargets filters them out.
 */
export function targetPacingTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: TargetPacingInput,
): Promise<ToolOutcome<TargetPacingOutput>> {
  const now = (deps.now ?? appNow)();
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => {
    const today = todayIn(brand.reportingTimeZone, now);
    const engagements = new Map(
      (await listEngagements(tx, brand.id, { status: "active" })).map((e) => [e.id, e]),
    );
    const listed = await listTargets(tx, brand.id, {
      reader: reader.targets,
      day: today,
      ...(input.engagement_id ? { engagementId: input.engagement_id.toLowerCase() } : {}),
    });
    // The active efforts among those the targets are set on (listEfforts reads at most 2000).
    const effortIds = [...new Set(listed.flatMap((t) => (t.effortId ? [t.effortId] : [])))];
    const efforts = new Set(
      effortIds.length
        ? (
            await listEfforts(tx, brand.id, {
              status: "active",
              ids: effortIds,
              limit: effortIds.length,
            })
          ).map((e) => e.id)
        : [],
    );
    const targets = listed.filter((t) =>
      t.engagementId !== null ? engagements.has(t.engagementId) : efforts.has(t.effortId ?? ""),
    );
    const history = new Map<string, TargetVersion[]>();
    for (const t of targets) {
      history.set(t.id, await listTargetVersions(tx, brand.id, t.id, { reader: reader.targets }));
    }
    const progress = await loadTargetProgress(
      tx,
      brand.id,
      targets,
      (t) => (t.engagementId ? engagements.get(t.engagementId) : undefined),
      history,
      { today, now },
    );
    return {
      today,
      targets: targets.map((t) => ({
        id: t.id,
        metric: t.metricKey,
        rule: t.rule,
        period: t.period,
        visibility: t.visibility,
        primary: t.isPrimary,
        engagement_id: t.engagementId,
        effort_id: t.effortId,
        reads: t.reads,
        revenue_scope: t.revenueScope,
        revenue_basis: t.revenueBasis,
        value: t.value === null ? null : trimDecimal(t.value),
        pacing: toolPacing(progress.get(t.id)),
      })),
    };
  });
}

export function listEngagementsTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: ListEngagementsInput,
): Promise<ToolOutcome<ListEngagementsOutput>> {
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => ({
    engagements: (
      await listEngagements(tx, brand.id, input.status ? { status: input.status } : {})
    ).map((e) => ({
      id: e.id,
      name: e.name,
      starts_on: e.startsOn,
      ends_on: e.endsOn,
      status: e.status,
      efforts: e.efforts,
    })),
  }));
}

export async function listEffortsTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: ListEffortsInput,
): Promise<ToolOutcome<ListEffortsOutput>> {
  if (input.active_from && input.active_to && input.active_from > input.active_to) {
    return refuse("invalid_request", "active_from is after active_to.");
  }
  const limit = input.limit ?? DEFAULT_EFFORTS;
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => {
    // One more than asked, to tell whether there are more.
    const efforts = await listEfforts(tx, brand.id, {
      limit: limit + 1,
      ...(input.engagement_id !== undefined
        ? { engagementId: input.engagement_id?.toLowerCase() ?? null }
        : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      ...(input.active_from ? { activeFrom: input.active_from } : {}),
      ...(input.active_to ? { activeTo: input.active_to } : {}),
    });
    return {
      efforts: efforts.slice(0, limit).map((e) => ({
        id: e.id,
        name: e.name,
        channel: e.channel,
        origin: e.origin,
        status: e.status,
        engagement_id: e.engagementId,
        starts_on: e.startsOn,
        ends_on: e.endsOn,
        campaigns: e.links,
      })),
      truncated: efforts.length > limit,
    };
  });
}

export function syncStatusTool(
  deps: ToolDeps,
  reader: ToolReader,
  input: SyncStatusInput,
): Promise<ToolOutcome<SyncStatusOutput>> {
  return forBrand(deps, reader, input.brand_id, async (tx, brand) => ({
    // Names, states and fixed error codes: never a credential, a login, or a platform's own text.
    connections: (await listBrandConnections(tx, brand.id)).map((c) => ({
      id: c.id,
      provider: c.provider,
      name: c.name,
      account_time_zone: c.accountTimeZone,
      account_currency: c.accountCurrency,
      enabled: c.enabled,
      in_reports: c.inReports,
      state: connectionKind(c),
      last_synced_at: lastSynced(c),
      complete_through: completeThrough(c),
      last_error: lastError(c),
      streams: c.streams.map((s) => ({
        stream: s.stream,
        status: s.status,
        last_success_at: s.lastSuccessAt,
        complete_through: s.completeThrough,
        consecutive_failures: s.consecutiveFailures,
        last_error: s.lastError,
        last_error_at: s.lastErrorAt,
      })),
    })),
  }));
}
