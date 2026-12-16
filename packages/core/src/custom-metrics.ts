/**
 * Custom metrics (ADR 0044, Decision 9): a team's own metric, built from any metric and shown like
 * any metric. These are the shapes a custom metric, its definition and its change log are stored
 * and returned in. They carry no database or Node code, so the builder can check a definition as
 * it's made.
 *
 * A definition is a tree a person can read in the builder, never a formula typed as text:
 * - a **metric**: any metric with its source (`sessions@ga4`, `ctr@google-ads`, a sheet's column,
 *   a picked field) or another custom metric (`metric.purchases@ga4`, `metric.paid_cpo`), which may itself read custom metrics, to any depth;
 * - a **number**, which only multiplies or divides;
 * - **calculated**: one side plus, minus, times or divided by the other;
 * - **filtered**: what it holds, counting only the rows where conditions hold on each source's own
 *   dimensions (ADR 0014's operators, evaluated per row as ADR 0043 evaluates fields).
 *
 * Whether each metric exists, which sources the tree reads, its units and whether it reads itself
 * need the catalog and the brand's other metrics, so the semantic layer checks those before a
 * custom metric is saved. A tree of one source is asked for as `metric.<key>@<source>`; one of
 * several as `metric.<key>` (ADR 0045).
 */
import { z } from "zod";
import { FIELD_MATCHES, FieldTest, MAX_CONDITIONS } from "./fields.ts";
import { isCustomMetricQueryKey, MetricKey, MetricSource } from "./metric-key.ts";

/** A custom metric's own key, without `metric.` and its source. */
export const CustomMetricKey = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,62}$/,
    "lowercase letters, numbers and underscores, starting with a letter",
  );

/** Which way is good news, as targets and views choose theirs. */
export const METRIC_DIRECTIONS = ["up", "down", "neutral"] as const;
export const MetricDirection = z.enum(METRIC_DIRECTIONS);
export type MetricDirection = z.infer<typeof MetricDirection>;
const Direction = MetricDirection;

/**
 * What a custom metric can read: a metric with its source (`spend@meta-ads`, a sheet's
 * `custom.<key>@<connection>`), or another custom metric. Never a bare catalog key, which would
 * add up every source (ADR 0042).
 */
export const MetricRef = z
  .string()
  .refine(
    (k) => isCustomMetricQueryKey(k) || (MetricKey.safeParse(k).success && k.includes("@")),
    "a metric with its source (sessions@ga4) or a custom metric",
  );

/** What a calculated metric does with its two sides. */
export const CALCULATIONS = ["add", "subtract", "multiply", "divide"] as const;
export type Calculation = (typeof CALCULATIONS)[number];

/** The units a team can give a custom metric: the catalog's, so it's formatted the same way. */
export const CUSTOM_METRIC_UNITS = ["count", "currency", "percent", "ratio", "seconds"] as const;
export const CustomMetricUnit = z.enum(CUSTOM_METRIC_UNITS);
export type CustomMetricUnit = z.infer<typeof CustomMetricUnit>;

/** The most nodes one definition holds. Depth through other custom metrics has no limit. */
export const MAX_METRIC_NODES = 50;
/** The most sources one filter names a condition for. */
export const MAX_FILTER_SOURCES = 20;
/** The largest number a calculation may use, either way. */
export const MAX_NUMBER = 1_000_000_000;

/**
 * The conditions a filter applies to one source's rows: all of them hold, or any, as a field's rule
 * combines its own. A source a filter names no conditions for isn't filtered, and the semantic
 * layer refuses a filter that leaves out a source it reads.
 */
export const SourceConditions = z
  .object({
    source: MetricSource,
    match: z.enum(FIELD_MATCHES),
    when: z.array(FieldTest).min(1, "add a condition").max(MAX_CONDITIONS),
  })
  .strict();
export type SourceConditions = z.infer<typeof SourceConditions>;

export type MetricNode =
  | { kind: "metric"; key: string }
  | { kind: "number"; value: number }
  | { kind: "calculated"; op: Calculation; left: MetricNode; right: MetricNode }
  | { kind: "filtered"; of: MetricNode; where: SourceConditions[] };

/** One node of a definition's tree. */
export const MetricNode: z.ZodType<MetricNode> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("metric"), key: MetricRef }).strict(),
    z
      .object({
        kind: z.literal("number"),
        value: z
          .number()
          .finite()
          .refine((v) => Math.abs(v) <= MAX_NUMBER, `up to ${MAX_NUMBER.toLocaleString("en")}`),
      })
      .strict(),
    z
      .object({
        kind: z.literal("calculated"),
        op: z.enum(CALCULATIONS),
        left: MetricNode,
        right: MetricNode,
      })
      .strict(),
    z
      .object({
        kind: z.literal("filtered"),
        of: MetricNode,
        where: z
          .array(SourceConditions)
          .min(1, "add a condition")
          .max(MAX_FILTER_SOURCES)
          .refine(
            (w) => new Set(w.map((c) => c.source)).size === w.length,
            "each source's conditions once",
          ),
      })
      .strict(),
  ]),
);

/** Every node of a tree, the root first. */
export function metricNodes(node: MetricNode): MetricNode[] {
  switch (node.kind) {
    case "calculated":
      return [node, ...metricNodes(node.left), ...metricNodes(node.right)];
    case "filtered":
      return [node, ...metricNodes(node.of)];
    default:
      return [node];
  }
}

/** Every metric a tree reads, each once, in the order they appear. */
export function metricRefs(node: MetricNode): string[] {
  const keys = metricNodes(node).flatMap((n) => (n.kind === "metric" ? [n.key] : []));
  return [...new Set(keys)];
}

/**
 * A custom metric's definition: a tree whose root calculates or filters (a lone metric or number
 * would only rename one), of at most MAX_METRIC_NODES nodes.
 */
export const CustomMetricDefinition = MetricNode.refine(
  (n): boolean => n.kind === "calculated" || n.kind === "filtered",
  "calculate or filter a metric",
).refine(
  (n) => metricNodes(n).length <= MAX_METRIC_NODES,
  `at most ${MAX_METRIC_NODES} steps: build part of it as its own metric`,
);
export type CustomMetricDefinition = MetricNode;

/** What a team sets on a custom metric: everything but its key and source, which stay once made. */
export const CustomMetricEdit = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    unit: CustomMetricUnit,
    direction: Direction,
    definition: CustomMetricDefinition,
  })
  .strict();
export type CustomMetricEdit = z.infer<typeof CustomMetricEdit>;

/** A new custom metric: its key, and what an edit sets. Its source comes from what it reads. */
export const CustomMetricInput = CustomMetricEdit.extend({ key: CustomMetricKey }).strict();
export type CustomMetricInput = z.infer<typeof CustomMetricInput>;

const changed = <T extends z.ZodType>(t: T) => z.object({ from: t, to: t }).strict();

/** What one edit changed. Only what changed is there; a definition is kept whole, before and after. */
export const CustomMetricEditDetail = z
  .object({
    label: changed(z.string()).optional(),
    unit: changed(CustomMetricUnit).optional(),
    direction: changed(Direction).optional(),
    definition: changed(MetricNode).optional(),
  })
  .strict();
export type CustomMetricEditDetail = z.infer<typeof CustomMetricEditDetail>;

export const CUSTOM_METRIC_CHANGE_ACTIONS = ["created", "edited", "archived", "restored"] as const;
export type CustomMetricChangeAction = (typeof CUSTOM_METRIC_CHANGE_ACTIONS)[number];

/**
 * One entry in a custom metric's change log, as stored: `created` keeps the metric as it was made,
 * `edited` what changed, and `archived` and `restored` nothing more.
 */
export const CustomMetricChangeDetail = z.discriminatedUnion("action", [
  z.object({ action: z.literal("created"), metric: CustomMetricEdit }).strict(),
  z.object({ action: z.literal("edited"), changes: CustomMetricEditDetail }).strict(),
  z.object({ action: z.literal("archived") }).strict(),
  z.object({ action: z.literal("restored") }).strict(),
]);
export type CustomMetricChangeDetail = z.infer<typeof CustomMetricChangeDetail>;

const Id = z.guid();
const Instant = z.iso.datetime({ offset: true });

/** A custom metric, as the API and the Fields page read it. */
export const CustomMetric = z
  .object({
    id: Id,
    /** Null for a workspace template, which brands copy. */
    brand_id: Id.nullable(),
    key: CustomMetricKey,
    /**
     * The one source it reads, asked for as `metric.<key>@<source>`; null for one that reads
     * several, asked for as `metric.<key>` (ADR 0045).
     */
    source: MetricSource.nullable(),
    label: z.string(),
    unit: CustomMetricUnit,
    direction: Direction,
    definition: MetricNode,
    archived_at: Instant.nullable(),
    created_by: Id.nullable(),
    created_at: Instant,
    updated_by: Id.nullable(),
    updated_at: Instant,
  })
  .strict();
export type CustomMetric = z.infer<typeof CustomMetric>;

/** One entry of a custom metric's change log, as read. */
export const CustomMetricChange = z
  .object({
    id: Id,
    changed_by: Id.nullable(),
    changed_at: Instant,
    detail: CustomMetricChangeDetail,
  })
  .strict();
export type CustomMetricChange = z.infer<typeof CustomMetricChange>;

/** Whether two trees are the same, whatever order their objects' keys were written in. */
export function sameTree(a: MetricNode, b: MetricNode): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** What an edit changed, for the change log. Null when it changed nothing. */
export function diffCustomMetric(
  before: CustomMetricEdit,
  after: CustomMetricEdit,
): CustomMetricEditDetail | null {
  const changes: CustomMetricEditDetail = {};
  if (before.label !== after.label) changes.label = { from: before.label, to: after.label };
  if (before.unit !== after.unit) changes.unit = { from: before.unit, to: after.unit };
  if (before.direction !== after.direction) {
    changes.direction = { from: before.direction, to: after.direction };
  }
  if (!sameTree(before.definition, after.definition)) {
    changes.definition = { from: before.definition, to: after.definition };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
