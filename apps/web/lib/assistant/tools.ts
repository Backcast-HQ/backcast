// The assistant's read tools (ADR 0024): the MCP server's, run in process through the same
// functions and schemas, as a person on one brand. A call naming another brand is refused as it is
// for a brand-scoped key. For an owner or admin, draft_custom_metric, draft_lookup, draft_target,
// draft_note, draft_field and draft_field_change too (ADR 0037): each stores a draft for them to
// accept in the app's editor (the Fields page, a target on its engagement's page, a note on the
// Notes page), and changes nothing else.
import "server-only";
import type { DataTool, ToolAnswer, TurnSoFar } from "@backcast/ai";
import {
  DraftCustomMetricInput,
  DraftFieldChangeInput,
  DraftFieldInput,
  DraftLookupInput,
  DraftNoteInput,
  DraftTargetInput,
  ListMetricTemplatesInput,
  ListBrandsInput,
  ListDimensionsInput,
  ListEffortsInput,
  ListEngagementsInput,
  ListMetricsInput,
  MAX_QUERY_DAYS,
  QueryRequest,
  SyncStatusInput,
  TargetPacingInput,
} from "@backcast/core";
import { METRICS } from "@backcast/semantic";
import type { z } from "zod";
import {
  draftCustomMetric,
  draftField,
  draftFieldChange,
  draftLookup,
  draftNote,
  draftTarget,
  type DraftWriter,
} from "../ai-drafts.ts";
import {
  listBrandsTool,
  listMetricTemplatesTool,
  listDimensionsTool,
  listEffortsTool,
  listEngagementsTool,
  listMetricsTool,
  DRAFT_FIELD_CHANGE_WORDS,
  DRAFT_FIELD_WORDS,
  DRAFT_LOOKUP_WORDS,
  DRAFT_TARGET_WORDS,
  toolWords,
  syncStatusTool,
  targetPacingTool,
  type ToolDeps,
  type ToolOutcome,
  type ToolReader,
} from "../mcp/tools.ts";
import { queryAs, type QueryApiDeps } from "../query-api.ts";

export type AssistantToolDeps = ToolDeps & Pick<QueryApiDeps, "report">;

const answer = <T extends Record<string, unknown>>(outcome: ToolOutcome<T>): ToolAnswer =>
  outcome.ok ? { ok: true, result: outcome.result } : { ok: false, error: outcome.error };

/** A draft the assistant made in this turn, for the chat's card. */
export interface MadeDraft {
  id: string;
  kind: "custom_metric" | "lookup" | "target" | "note" | "field" | "field_change";
  label: string;
  summary: string;
  flagged: number;
  /** A target draft's engagement, whose page opens it. */
  engagementId?: string;
}

/** One tool: its schema parses the model's input before `run` sees it. */
function readTool<S extends z.ZodType>(
  description: string,
  input: S,
  run: (input: z.infer<S>, turn?: TurnSoFar) => Promise<ToolAnswer>,
  opts: { drafts?: boolean } = {},
): DataTool {
  return {
    description,
    input,
    ...(opts.drafts ? { drafts: true } : {}),
    run: async (raw, turn) => {
      const parsed = input.safeParse(raw);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            error: { code: "invalid_request", message: "The input doesn't match the schema." },
          },
        };
      }
      return run(parsed.data, turn);
    },
  };
}

/**
 * The read tools, answering as `reader`, and with `drafting`, draft_custom_metric, draft_lookup and
 * draft_target, drafting for its writer and telling `made` of each draft it stores.
 */
export function assistantTools(
  deps: AssistantToolDeps,
  reader: ToolReader,
  drafting?: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): Record<string, DataTool> {
  const tools = { db: deps.db, ...(deps.now ? { now: deps.now } : {}) };
  /** What a tool's description adds about sources (ADR 0042) and source fields. */
  const more = (tool: "list_metrics" | "list_dimensions" | "query_metrics" | "target_pacing") =>
    toolWords(tool);
  return {
    list_brands: readTool(
      "The brand this conversation is about, with its id, currency, time zone and business type.",
      ListBrandsInput,
      async () => answer(await listBrandsTool(tools, reader)),
    ),
    list_metrics: readTool(
      "The metric catalog: each metric's key, unit, which way is good news, and how it adds up. With brand_id, also the brand's custom metrics." +
        more("list_metrics"),
      ListMetricsInput,
      async (input) => answer(await listMetricsTool(tools, reader, input)),
    ),
    list_dimensions: readTool(
      "The brand's custom dimensions, which sort its campaigns into groups; query_metrics can split by one or filter on its values." +
        more("list_dimensions"),
      ListDimensionsInput,
      async (input) => answer(await listDimensionsTool(tools, reader, input)),
    ),
    query_metrics: readTool(
      `Metrics for the brand over a range of days (at most ${MAX_QUERY_DAYS}), by day, week, month or in total, optionally compared with the period before or a year earlier, split by platform, campaign, a custom dimension or a source's own (web.channel_group, web.source, web.medium, web.campaign, web.device, web.new_vs_returning, web.landing_page, web.page, web.event_name, web.item_name, web.item_brand, web.item_category, search.query, search.device, geo.country, geo.region, product.title, product.variant, product.vendor, product.type, product.sku, order.customer_type, order.sales_channel, order.discount_code, order.landing_page, order.referring_site, order.visit_source, order.utm_source, order.utm_medium, order.utm_campaign, order.utm_content, order.utm_term, customer.cohort, or the ad platforms' ad.ad_group, ad.ad, ad.ad_type, ad.landing_page, ad.device, ad.keyword, ad.match_type, ad.search_term, ad.campaign_group, or organic social's social.traffic_source and social.content_type, or Recharge's and Skio's subscription.product, subscription.variant, subscription.interval, subscription.is_prepaid, subscription.cancellation_reason and subscription.charge_type, or Semrush's seo.domain, seo.market and rank.keyword, or the review apps' review.rating, review.subject and review.product, or CallRail's call.source, call.medium, call.campaign, call.tracker, call.tracker_type and form.name, or the affiliate networks' affiliate.partner and affiliate.state, or organic posts' post.id, post.caption, post.format, post.published_date, post.weekday and post.hour, which split only the post metrics), with targets, and with timeline flags (flags: true, or kinds): the brand's notes, campaign changes, creative launches, posts published and efforts' starts and ends, from the sources the metrics read. Values are exact decimal strings in the brand's currency; null is no data. Rows stop at meta.complete_through; read meta.warnings.${more("query_metrics")}`,
      QueryRequest,
      async (input) => {
        const { outcome } = await queryAs(
          {
            db: deps.db,
            ...(deps.now ? { now: deps.now } : {}),
            ...(deps.report ? { report: deps.report } : {}),
          },
          reader,
          input,
        );
        return outcome.ok
          ? { ok: true, result: outcome.result as unknown as Record<string, unknown> }
          : { ok: false, error: outcome.error };
      },
    ),
    target_pacing: readTool(
      "The brand's targets on its active engagements and efforts, with the value in force today and how each is pacing." +
        more("target_pacing"),
      TargetPacingInput,
      async (input) => answer(await targetPacingTool(tools, reader, input)),
    ),
    list_engagements: readTool(
      "The brand's engagements: the scopes of work its efforts and targets belong to.",
      ListEngagementsInput,
      async (input) => answer(await listEngagementsTool(tools, reader, input)),
    ),
    list_efforts: readTool(
      "The brand's efforts, newest first: its platform campaigns, email sends and flows. Filter by engagement, status, channel or the days they ran.",
      ListEffortsInput,
      async (input) => answer(await listEffortsTool(tools, reader, input)),
    ),
    sync_status: readTool(
      "The brand's connections and whether their data is current, to explain a gap or a sync_behind warning.",
      SyncStatusInput,
      async (input) => answer(await syncStatusTool(tools, reader, input)),
    ),
    list_metric_templates: readTool(
      "The Fields page's metric templates: common formulas (ROAS, MER, cost per order and the like), one variant per source, each with the brand's ad platforms it can add up and whether the brand can use it.",
      ListMetricTemplatesInput,
      async (input) => answer(await listMetricTemplatesTool(tools, reader, input)),
    ),
    ...(drafting
      ? {
          draft_custom_metric: draftTool(tools, drafting),
          draft_lookup: lookupDraftTool(tools, drafting),
          draft_target: targetDraftTool(tools, drafting),
          draft_note: noteDraftTool(tools, drafting),
          draft_field: fieldDraftTool(tools, drafting),
          draft_field_change: fieldChangeDraftTool(tools, drafting),
        }
      : {}),
  };
}

/** draft_custom_metric, for a person who can build custom metrics. */
function draftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    "Drafts a custom metric for the brand, from a template (list_metric_templates) or from its steps, for the person to open on the Fields page and accept or discard. Nothing is saved until they accept. Its numbers in the name and summary are checked.",
    DraftCustomMetricInput,
    async (input, turn) => {
      const outcome = await draftCustomMetric(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "custom_metric",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** draft_lookup, for a person who can change lookups. */
function lookupDraftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    `${DRAFT_LOOKUP_WORDS} The person opens it on the Fields page and accepts or discards it; nothing is saved until they accept. The numbers in its names and summary are checked.`,
    DraftLookupInput,
    async (input, turn) => {
      const outcome = await draftLookup(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "lookup",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** draft_target, for a person who can set targets. */
function targetDraftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    `${DRAFT_TARGET_WORDS} The person opens it on the engagement's page and accepts or discards it; nothing is saved until they accept. The numbers in its summary are checked.`,
    DraftTargetInput,
    async (input, turn) => {
      const outcome = await draftTarget(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "target",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
          engagementId: outcome.result.engagement_id,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** draft_note, for any member: notes are every member's to write (ADR 0053). */
function noteDraftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    "Drafts a note on the brand: a few words pinned to a day (or a run of days), shown as a flag on its charts, such as a sale, a site change or a launch the person tells you about. Internal unless the person asks for it shared. The person opens it on the brand's Notes page and accepts or discards it; nothing is saved until they accept. Never write that something caused a change in the numbers. The numbers in its text and summary are checked.",
    DraftNoteInput,
    async (input, turn) => {
      const outcome = await draftNote(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "note",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** draft_field, for a person who can change fields. */
function fieldDraftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    `${DRAFT_FIELD_WORDS} The person opens it on the Fields page and accepts or discards it; nothing is saved until they accept. The numbers in its name, values and summary are checked.`,
    DraftFieldInput,
    async (input, turn) => {
      const outcome = await draftField(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "field",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** draft_field_change, for a person who can change fields. */
function fieldChangeDraftTool(
  deps: AssistantToolDeps,
  drafting: { writer: DraftWriter; made: (draft: MadeDraft) => void },
): DataTool {
  return readTool(
    `${DRAFT_FIELD_CHANGE_WORDS} The person opens it on the Fields page, with the rules before and after, and accepts or discards it; nothing is saved until they accept. The numbers in its new name, new values and summary are checked.`,
    DraftFieldChangeInput,
    async (input, turn) => {
      const outcome = await draftFieldChange(deps, drafting.writer, input, turn, METRIC_WORDS);
      if (outcome.ok) {
        drafting.made({
          id: outcome.result.draft_id,
          kind: "field_change",
          label: outcome.result.label,
          summary: input.summary,
          flagged: outcome.result.flagged,
        });
      }
      return answer(outcome);
    },
    { drafts: true },
  );
}

/** Plural words in the catalog's labels (`orders`, `clicks`): a small count before one is checked. */
export const METRIC_WORDS: ReadonlySet<string> = new Set(
  METRICS.flatMap((m) =>
    m.label
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 3 && w.endsWith("s") && !w.endsWith("ss")),
  ),
);
