// Asking the assistant (ADR 0024): one question from a person on one brand, answered with the
// workspace's own model and key through the read tools, checked, saved to the person's private
// conversation, and counted in ai_usage. Behind BACKCAST_AI until the chat panel lands.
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
  type TurnLimits,
  type TurnResult,
} from "@backcast/ai";
import type { Secret } from "@backcast/core";
import {
  aiAsksSince,
  aiTokensSince,
  appendMessages,
  conversationTitle,
  createConversation,
  getAiSettings,
  getBrand,
  getConversation,
  openAiKey,
  recordAiUsage,
  withMember,
  type Connection,
  type Vault,
} from "@backcast/db";
import { appNow } from "../clock.ts";
import { todayIn } from "../overview.ts";
import { assistantTools, METRIC_WORDS } from "./tools.ts";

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

/** The first instant of `now`'s month, in UTC: the monthly token limit counts from here. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Answers one question. Never throws for a provider failure: that's an outcome with a message. */
export async function ask(deps: AskDeps, input: AskInput): Promise<AskOutcome> {
  const question = input.question.trim();
  if (!question) return refuse("empty");
  if (question.length > MAX_QUESTION) return refuse("too_long");
  const now = (deps.now ?? appNow)();
  const { workspaceId, userId, brandId } = input;

  // As a member: the brand check the brand's pages use, the settings, and the limits.
  const found = await withMember(deps.db.tenant, userId, workspaceId, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return "not_found" as const;
    const settings = await getAiSettings(tx, workspaceId);
    if (!settings) return "not_set_up" as const;
    if (
      (await aiAsksSince(tx, workspaceId, userId, new Date(+now - RATE_WINDOW_MS))) >= RATE_LIMIT
    ) {
      return "rate_limited" as const;
    }
    if (
      settings.monthlyTokenLimit !== null &&
      (await aiTokensSince(tx, workspaceId, monthStart(now))) >= settings.monthlyTokenLimit
    ) {
      return "over_limit" as const;
    }
    const expected = { provider: settings.provider, baseUrl: settings.baseUrl };
    const key = await openAiKey(tx, deps.vault, workspaceId, expected);
    return { brand, settings, key };
  });
  if (typeof found === "string") return refuse(found);
  const { brand, settings, key } = found;

  // The person's own conversation, if they named one: RLS shows them nothing else.
  const history = input.conversationId
    ? await deps.db.tenant.withWorkspaceUser(workspaceId, userId, (tx) =>
        getConversation(tx, workspaceId, userId, input.conversationId as string),
      )
    : null;
  if (input.conversationId && (!history || history.brandId !== brand.id)) {
    return refuse("not_found");
  }

  const model = deps.model
    ? deps.model(settings, key)
    : languageModel(settings, key, deps.fetch ?? aiFetch());
  // In the core every member reads internal and shared targets; a brand-scoped role (PRO) would
  // narrow this through the same rule the brand's pages use (ADR 0011).
  const reader = { workspaceId, brandId: brand.id, targets: "internal" as const };
  const tools = assistantTools(
    {
      db: deps.db,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.report ? { report: deps.report } : {}),
    },
    reader,
  );
  const turn = await runTurn({
    model,
    system: systemPrompt(
      {
        id: brand.id,
        name: brand.name,
        currency: brand.reportingCurrency,
        timeZone: brand.reportingTimeZone,
      },
      todayIn(brand.reportingTimeZone, now),
    ),
    history: (history?.messages ?? []).map((m) => ({ role: m.role, content: m.content })),
    question,
    tools,
    metricWords: METRIC_WORDS,
    ...(deps.limits ? { limits: deps.limits } : {}),
  });

  const text =
    turn.outcome === "answered"
      ? turn.text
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
        toolCalls: turn.toolCalls.map((c) => ({ tool: c.tool, input: c.input })),
        checked: {
          outcome: turn.outcome,
          prompt: PROMPT_VERSION,
          ...(turn.check ?? {}),
        },
        model: turn.outcome === "answered" ? settings.model : null,
      },
    ]);
    await recordAiUsage(tx, workspaceId, {
      userId,
      brandId: brand.id,
      provider: settings.provider,
      model: settings.model,
      inputTokens: turn.usage.inputTokens,
      outputTokens: turn.usage.outputTokens,
      tools: turn.toolCalls.map((c) => c.tool),
      numbersChecked: turn.check?.checked ?? 0,
      numbersFlagged: turn.check?.flagged.length ?? 0,
      outcome: turn.outcome,
    });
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
  };
}
