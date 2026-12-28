export * from "./catalog.ts";
export { aggregate, type DailyValues, type RatioParts } from "./aggregate.ts";
export {
  AD_PROVIDERS,
  catalogInputs,
  resolveInput,
  UNBOUND,
  type Binding,
  type PickedMetricRead,
} from "./bindings.ts";
export {
  dimensionValue,
  fallbackReadsOf,
  fieldNeeds,
  fieldReadsOf,
  fieldValues,
  type Campaign,
  type FieldRules,
  type FieldSet,
  type RowDimensions,
} from "./fields.ts";
export { compileLookup, isOfSource, lookupSourcesOf, type LookupSpec } from "./lookups.ts";
export {
  brandPickedMetrics,
  pickedMetricInfo,
  pickedMetricReads,
  pickedMetricUnit,
  type BrandPickedMetric,
  type PickedMetricInfo,
} from "./picked.ts";
export {
  brandDimensions,
  MAX_RANKED,
  MAX_UNNAMED_LISTED,
  rankedValues,
  rankingInput,
  unnamedValues,
  brandHasValue,
  type RankedValues,
  type UnnamedValues,
} from "./ranking.ts";
export {
  campaignTotals,
  type CampaignTotal,
  GRANULARITIES,
  MAX_QUERY_DAYS,
  periods,
  QueryError,
  queryMetrics,
  retentionWarning,
  storedPeriod,
  MAX_UNNAMED,
  type Granularity,
  type LookupRead,
  type MetricQuery,
  type MetricResult,
  type PeriodRow,
  type QueryWarning,
} from "./query.ts";
export { comparePeriods, runQuery, type Compare, type RunResponse } from "./api.ts";
export {
  bareKeyReads,
  bindingSources,
  brandBareKeyReads,
  effortSources,
  brandSourcedKeys,
  CONNECTION_DIMENSION,
  genericProviders,
  isSourcedKey,
  metricSources,
  parseSourcedKey,
  querySourcedMetrics,
  SOURCE_SEPARATOR,
  sourcedKeyProblem,
  type SourcedKey,
  type SourcedResult,
  type SourceRead,
} from "./sources.ts";
export {
  customMetricSources,
  type CustomMetricSource,
  type CustomMetricSources,
} from "./custom.ts";
export {
  brandMetricTemplates,
  fitTemplates,
  METRIC_TEMPLATE_GROUPS,
  METRIC_TEMPLATES,
  metricTemplate,
  minPlatforms,
  templateMetric,
  templatePlatforms,
  templateSources,
  type MetricTemplate,
  type MetricTemplateGroup,
  type TemplateFit,
  type TemplateTerm,
} from "./metric-templates.ts";
export { listKeyEvents, type KeyEventSeen } from "./key-events.ts";
export {
  effortTotal,
  effortProviders,
  loadEffortScope,
  queryEffortMetrics,
  type EffortTotal,
  type EffortResult,
} from "./efforts.ts";
export { EFFORT_DIMENSION, type EffortLinkRef, type EffortScope } from "./effort-scope.ts";
export { queryTargets, trimDecimal, type TargetReader } from "./targets.ts";
export {
  conversionBreakdown,
  CONVERSION_PROVIDERS,
  type ConversionActionLine,
  type ConversionBreakdown,
  type ConversionProvider,
  type ConversionSource,
} from "./conversions.ts";
export {
  brandCustomMetrics,
  builtMetricKey,
  metricKeySources,
  checkCustomMetric,
  checkSourcedTree,
  queryCustomMetrics,
  type CustomMetricResult,
} from "./custom-metrics.ts";
export {
  CHANGE_LOGS,
  changeLabel,
  changeLogsUnread,
  flagConnections,
  queryFlags,
  STOPPED_AFTER_DAYS,
  type FlagConnection,
  type FlagQuery,
} from "./flags.ts";
export { brandDimensionNames, pickedDimensionLabels } from "./dimension-names.ts";
export { providerName } from "./provider-names.ts";
export { METRIC_WORDS } from "./metric-words.ts";
export { metricInfo, type MetricInfo, type MetricNames } from "./metric-info.ts";
export { brandStarterSources, starterSources } from "./overview-sources.ts";
export {
  isCumulative,
  loadRunningTargets,
  loadTargetNames,
  loadTargetProgress,
  type MissingRate,
  type OwnerDates,
  type PickedAggregations,
  type ProgressView,
  type RunningTargets,
} from "./target-progress.ts";
export {
  BRAND_STATEMENT_TIMEOUT_MS,
  BrandReader,
  BRANDS_AT_ONCE,
  BRANDS_CALL_TIMEOUT_MS,
  MAX_BRANDS_PER_CALL,
  type BrandAnswer,
  type BrandDays,
  type BrandFailure,
  type BrandGoals,
  type BrandMetric,
  type BrandRatioParts,
  type BrandReaderDeps,
  type BrandsGoalsQuery,
  type BrandsQuery,
  type BrandsScope,
  type BrandTarget,
  type MetricSource,
} from "./across-brands.ts";
export {
  brandServices,
  PortfolioError,
  portfolioRows,
  type PortfolioBrand,
  type PortfolioFailure,
  type PortfolioProblem,
  type PortfolioQuery,
  type PortfolioTarget,
  type PortfolioTile,
  type PortfolioUnit,
} from "./portfolio.ts";
