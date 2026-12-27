// Asking the assistant (ADR 0024): one question from a person on one brand, answered with the
// workspace's own model and key through the read tools, checked, saved to the person's private
// conversation, and counted in ai_usage.
import "server-only";
import {
  aiFetch,
  languageModel,
  PROMPT_VERSION,
  runTurn,
  systemPrompt,
  type FetchFunction,
  type LanguageModel,
  type ModelSettings,
  type PromptPage,
  type TurnLimits,
  type TurnResult,
} from "@backcast/ai";
import type { Secret } from "@backcast/core";
import {
  appendMessages,
  conversationTitle,
  createConversation,
  finishAiUsage,
  getAiSettings,
  getBrand,
  getConversation,
  linkAiDraftsToConversation,
  openAiKey,
  reserveAiUsage,
  withMember,
  type Connection,
  type ScopedTx,
  type Vault,
} from "@backcast/db";
import { appNow } from "../clock.ts";
import { todayIn } from "../overview.ts";
import { dashboardDays } from "../dashboard.ts";
import { shownReport } from "../report-shown.ts";
import { canAddBrands } from "../tenancy-forms.ts";
import { readPage } from "./page-context.ts";
import { assistantTools, METRIC_WORDS, type MadeDraft } from "./tools.ts";

/** Each person may ask this many questions in RATE_WINDOW_MS. */
export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 10 * 60_000;
/** The longest question the assistant takes. */
export const MAX_QUESTION = 4000;

export interface AskDeps {
  db: Connection;
  vault: Vault;
  now?: () => Date;
  report?: (error: unknown) => void;
  /** For tests: the model to answer with, instead of the provider's. */
  model?: (settings: ModelSettings, key: Secret | null) => LanguageModel;
  fetch?: FetchFunction;
  limits?: Partial<TurnLimits>;
}

export interface AskInput {
  workspaceId: string;
  userId: string;
  brandId: string;
  /** Null to start a conversation. */
  conversationId: string | null;
  question: string;
  /**
   * The address of the page the person asks from (a path and query), for the page's context:
   * which page, the period it shows, the saved report open. Anything else is ignored.
   */
  page?: string;
  /**
   * The member asking through their own session: asking counts as them being active. Leave it off
   * for anyone acting as them.
   */
  active?: boolean;
  /** Told as each tool call starts: the chat shows what's being read while the model works. */
  onToolCall?: (tool: string) => void;
  /**
   * The host made the workspace read only (ADR 0017): no draft tools, since nothing could accept
   * a draft. Reading stays.
   */
  readOnly?: boolean;
}

export type AskRefusal =
  "empty" | "too_long" | "not_found" | "not_set_up" | "rate_limited" | "over_limit";

export type AskOutcome =
  | {
      ok: true;
      conversationId: string;
      outcome: TurnResult["outcome"];
      /** The answer, or the app's own words when there's none. */
      text: string;
      /** Written by AI (an answer), or by Backcast (a stop or a failure). */
      byModel: boolean;
      check: TurnResult["check"];
      model: string;
      /** Which tools ran, with what input; never their results. */
      toolCalls: { tool: string; input: unknown }[];
      /** The drafts this turn made (ADR 0037), for the person to open and accept. */
      drafts: MadeDraft[];
    }
  | { ok: false; reason: AskRefusal; message: string };

const REFUSALS: Record<AskRefusal, string> = {
  empty: "Ask a question.",
  too_long: `Questions can be at most ${MAX_QUESTION} characters.`,
  not_found: "No such brand or conversation.",
  not_set_up: "The assistant isn't set up in this workspace yet. An owner or admin can set it up.",
  rate_limited: "That's a lot of questions at once. Wait a few minutes and ask again.",
  over_limit: "This workspace has used its AI tokens for the month. It starts again next month.",
};
const refuse = (reason: AskRefusal): AskOutcome => ({
  ok: false,
  reason,
  message: REFUSALS[reason],
});

/** What the conversation shows when the model gave no answer. */
export const STOPPED =
  "No answer within this turn's limits. Try a narrower question, such as one metric over one period.";

/** Postgres refuses NUL in text; a model or a question may still carry one. */
const noNul = (text: string) => text.replaceAll("\u0000", "");

/** A tool call's input without NUL in any string, for the jsonb column. */
function inputWithoutNul(value: unknown): unknown {
  if (typeof value === "string") return noNul(value);
  if (Array.isArray(value)) return value.map(inputWithoutNul);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [noNul(k), inputWithoutNul(v)]),
    );
  }
  return value;
}

/**
 * The page's context for the prompt, read as the person: a saved report's name comes from the
 * brand's own reports under RLS, and a report the person can't open leaves the page out.
 */
async function pageFor(
  tx: ScopedTx,
  brand: { id: string; reportingTimeZone: string },
  url: string | undefined,
  now: Date,
): Promise<PromptPage | undefined> {
  if (!url) return undefined;
  const today = todayIn(brand.reportingTimeZone, now);
  const page = readPage(url, brand.id);
  if (!page) return undefined;
  const { reportId, dashboard, ...rest } = page;
  if (dashboard) {
    // The Overview shows its Dashboard: the days are its date range, as the page resolves it.
    const days = await dashboardDays(tx, brand.id, dashboard.picks, today);
    return days ? { ...rest, ...days } : rest;
  }
  if (!reportId) return rest;
  const report = await shownReport(tx, brand.id, reportId);
  return report ? { ...rest, report: report.name } : undefined;
}

/** Answers one question. Never throws for a provider failure: that's an outcome with a message. */
export async function ask(deps: AskDeps, input: AskInput): Promise<AskOutcome> {
  const question = noNul(input.question).trim();
  if (!question) return refuse("empty");
  if (question.length > MAX_QUESTION) return refuse("too_long");
  const now = (deps.now ?? appNow)();
  const { workspaceId, userId, brandId } = input;

  // The person's own conversation, if they named one: RLS shows them nothing else. Read before
  // the limits, so a wrong id doesn't count as a question.
  const history = input.conversationId
    ? await deps.db.tenant.withWorkspaceUser(workspaceId, userId, (tx) =>
        getConversation(tx, workspaceId, userId, input.conversationId as string),
      )
    : null;
  if (input.conversationId && (!history || history.brandId !== brandId)) {
    return refuse("not_found");
  }

  // As a member: the brand check the brand's pages use, the settings, and the limits. Passing
  // them writes the usage row now, so concurrent questions count each other and a question whose
  // answer is lost on the way still counts.
  const found = await withMember(
    deps.db.tenant,
    userId,
    workspaceId,
    async (tx, role) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return "not_found" as const;
      const settings = await getAiSettings(tx, workspaceId);
      if (!settings) return "not_set_up" as const;
      const expected = { provider: settings.provider, baseUrl: settings.baseUrl };
      const key = await openAiKey(tx, deps.vault, workspaceId, expected);
      const reserved = await reserveAiUsage(
        tx,
        workspaceId,
        { userId, brandId: brand.id, provider: settings.provider, model: settings.model },
        {
          perPerson: RATE_LIMIT,
          windowMs: RATE_WINDOW_MS,
          monthlyTokens: settings.monthlyTokenLimit,
        },
      );
      if (!reserved.ok) return reserved.reason;
      const page = await pageFor(tx, brand, input.page, now);
      return { brand, settings, key, usageId: reserved.id, page, role };
    },
    { active: input.active === true },
  );
  if (typeof found === "string") return refuse(found);
  const { brand, settings, key, usageId, page, role } = found;

  const model = deps.model
    ? deps.model(settings, key)
    : languageModel(settings, key, deps.fetch ?? aiFetch());
  // The tools read as the person: their brands (ADR 0060), checked again at each call, so access
  // taken away mid-answer stops there. A member of the team reads internal and shared targets.
  const reader = {
    workspaceId,
    memberId: userId,
    brandId: brand.id,
    targets: "internal" as const,
  };
  // Drafts only for someone who could accept one: an owner or admin, in a workspace not read only.
  const canDraft = canAddBrands(role) && input.readOnly !== true;
  const drafts: MadeDraft[] = [];
  const tools = assistantTools(
    {
      db: deps.db,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.report ? { report: deps.report } : {}),
    },
    reader,
    canDraft
      ? {
          writer: {
            workspaceId,
            userId,
            brandId: brand.id,
            origin: {
              source: "assistant",
              conversationId: input.conversationId,
              provider: settings.provider,
              model: settings.model,
              promptVersion: PROMPT_VERSION,
            },
          },
          made: (draft) => drafts.push(draft),
        }
      : undefined,
  );
  const turn = await runTurnSafely({
    model,
    system: systemPrompt(
      {
        id: brand.id,
        name: brand.name,
        currency: brand.reportingCurrency,
        timeZone: brand.reportingTimeZone,
      },
      todayIn(brand.reportingTimeZone, now),
      page,
      { drafts: canDraft },
    ),
    history: (history?.messages ?? []).map((m) => ({ role: m.role, content: m.content })),
    question,
    tools,
    metricWords: METRIC_WORDS,
    ...(deps.limits ? { limits: deps.limits } : {}),
    ...(deps.report ? { report: deps.report } : {}),
    ...(input.onToolCall ? { onToolCall: input.onToolCall } : {}),
  });

  // What the answer used, filled in before anything else can fail, in its own transaction.
  await withMember(deps.db.tenant, userId, workspaceId, (tx) =>
    finishAiUsage(tx, workspaceId, usageId, {
      inputTokens: turn.usage.inputTokens,
      outputTokens: turn.usage.outputTokens,
      tools: turn.toolCalls.map((c) => c.tool),
      numbersChecked: turn.check?.checked ?? 0,
      numbersFlagged: turn.check?.flagged.length ?? 0,
      outcome: turn.outcome,
    }),
  );

  const text =
    turn.outcome === "answered"
      ? noNul(turn.text)
      : turn.outcome === "stopped"
        ? STOPPED
        : (turn.error?.message ?? "The call to the provider failed.");
  // Saved: the question and what came back, with the tool calls and the check; never the results.
  const conversationId = await deps.db.tenant.withWorkspaceUser(workspaceId, userId, async (tx) => {
    const id =
      input.conversationId ??
      (await createConversation(tx, workspaceId, userId, brand.id, conversationTitle(question)));
    await appendMessages(tx, workspaceId, userId, id, [
      { role: "user", content: question },
      {
        role: "assistant",
        content: text,
        toolCalls: turn.toolCalls.map((c) => ({ tool: c.tool, input: inputWithoutNul(c.input) })),
        checked: {
          outcome: turn.outcome,
          prompt: PROMPT_VERSION,
          ...(turn.check ?? {}),
          ...(drafts.length > 0 ? { drafts } : {}),
        },
        model: turn.outcome === "answered" ? settings.model : null,
      },
    ]);
    await linkAiDraftsToConversation(
      tx,
      drafts.map((d) => d.id),
      id,
    );
    return id;
  });
  return {
    ok: true,
    conversationId,
    outcome: turn.outcome,
    text,
    byModel: turn.outcome === "answered",
    check: turn.check,
    model: settings.model,
    toolCalls: turn.toolCalls.map((c) => ({ tool: c.tool, input: inputWithoutNul(c.input) })),
    drafts,
  };
}

/**
 * runTurn, with a throw it didn't expect as a failed turn, so the usage row is still filled in
 * and the person gets an answer to show. runTurn handles provider and check failures itself and
 * keeps what they used; this is only a last resort.
 */
async function runTurnSafely(req: Parameters<typeof runTurn>[0]): Promise<TurnResult> {
  try {
    return await runTurn(req);
  } catch (error) {
    req.report?.(error);
    return {
      outcome: "failed",
      text: "",
      toolCalls: [],
      check: null,
      usage: { inputTokens: 0, outputTokens: 0 },
    };
  }
}
