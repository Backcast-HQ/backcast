// One turn of the assistant (ADR 0024): the person's question, the model calling the read tools
// and `compute` (at most eight calls), the answer, and the number check, which re-runs the turn's
// data tool calls and traces every number in the answer to them.
import { dataText } from "@backcast/core";
import {
  generateText,
  isStepCount,
  tool,
  ToolChoiceViolationError,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import type { z } from "zod";
import { checkNumbers, type CheckResult } from "./check.ts";
import { compute, ComputeInput } from "./compute.ts";
import { describeProviderError, type ProviderFailure } from "./errors.ts";

/** A tool's answer, as the MCP tools give it: a result, or an ApiError body. */
export type ToolAnswer =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; error: { error: { code: string; message: string } } };

/** How a step ends when it gives no answer. */
const UNFINISHED = new Set(["tool-calls", "length", "content-filter"]);

/**
 * What a turn has read so far, for a draft tool (ADR 0037) to check the numbers in its draft's text
 * against, as the answer's are checked: the data tools' results, the `compute` results, and what
 * the person typed.
 */
export interface TurnSoFar {
  results: readonly unknown[];
  computes: readonly { input: ComputeInput; result: string }[];
  typed: readonly string[];
}

/**
 * A tool, run as the person on their brand. A read tool's result is data the answer may state, and
 * the check re-runs it with the same input. A draft tool (`drafts`) stores a draft for the person
 * to accept in the app (ADR 0037): it's never re-run, its result is never a number the answer
 * may state, and it's given what the turn has read so far.
 */
export interface DataTool {
  description: string;
  input: z.ZodType;
  run: (input: unknown, turn?: TurnSoFar) => Promise<ToolAnswer>;
  drafts?: boolean;
}

export interface TurnLimits {
  /** Tool calls in one turn, compute included. */
  toolCalls: number;
  maxOutputTokens: number;
  /** For the whole turn, every step included. */
  timeoutMs: number;
  /** Earlier messages sent with the question. */
  history: number;
}

export const TURN_LIMITS: TurnLimits = {
  toolCalls: 8,
  maxOutputTokens: 2000,
  timeoutMs: 120_000,
  history: 20,
};

export interface TurnRequest {
  model: LanguageModel;
  system: string;
  /** The conversation so far: text only, never earlier tool results. */
  history: readonly { role: "user" | "assistant"; content: string }[];
  question: string;
  tools: Readonly<Record<string, DataTool>>;
  /** Plural metric words (`orders`): a small count before one is still checked. */
  metricWords?: ReadonlySet<string>;
  limits?: Partial<TurnLimits>;
  abortSignal?: AbortSignal;
  /** Told of a bug in checking an answer; never of a provider's error, which can hold a key. */
  report?: (error: unknown) => void;
  /** Told as each tool call starts, within the limit, so a chat can show what's being read. */
  onToolCall?: (tool: string) => void;
}

/** A tool call the answer made: its name and input, and whether it answered. */
export interface TurnCall {
  tool: string;
  input: unknown;
  ok: boolean;
}

export interface TurnCheck extends CheckResult {
  /** A re-run answered differently from what the model saw: the data changed mid-answer. */
  stale: boolean;
}

export interface TurnResult {
  /** answered; stopped (no answer within the limits); failed (the provider failed). */
  outcome: "answered" | "stopped" | "failed";
  text: string;
  toolCalls: TurnCall[];
  check: TurnCheck | null;
  usage: { inputTokens: number; outputTokens: number };
  error?: ProviderFailure;
}

const refusal = (code: string, message: string) => ({ error: { code, message } });

/** Runs one turn. Never throws: a provider failure is a `failed` result with a safe message. */
export async function runTurn(req: TurnRequest): Promise<TurnResult> {
  const limits = { ...TURN_LIMITS, ...req.limits };
  const calls: TurnCall[] = [];
  const data: { tool: string; input: unknown; result: unknown }[] = [];
  const computes: { input: ComputeInput; result: string }[] = [];
  // What the person wrote: numbers they typed aren't checked.
  const typed = [
    ...req.history.filter((m) => m.role === "user").map((m) => m.content),
    req.question,
  ];
  // Calls are counted when they start: a step's calls run at once, so counting finished ones
  // would let a step of many past the limit.
  let started = 0;
  /** Takes a call against the turn's limit; false once it's used up. */
  const take = () => started < limits.toolCalls && ++started > 0;
  const spent = () => started >= limits.toolCalls;
  const over = refusal(
    "limit",
    `This turn has used its ${limits.toolCalls} tool calls. Answer with what you have.`,
  );
  // Each result goes to the model as marked data, as the MCP server's text results do.
  const marked = (name: string) => ({
    toModelOutput: ({ output }: { output: unknown }) => ({
      type: "text" as const,
      value: dataText(name, output),
    }),
  });

  // A listener can never change a turn: one that throws (a closed stream) is ignored.
  const heard = (name: string) => {
    try {
      req.onToolCall?.(name);
    } catch {
      // Ignored.
    }
  };

  const tools: ToolSet = {};
  for (const [name, t] of Object.entries(req.tools)) {
    tools[name] = tool({
      description: t.description,
      inputSchema: t.input,
      execute: async (input: unknown) => {
        if (!take()) return over;
        heard(name);
        let answer: ToolAnswer;
        try {
          answer = t.drafts
            ? await t.run(input, { results: data.map((d) => d.result), computes, typed })
            : await t.run(input);
        } catch {
          answer = { ok: false, error: refusal("internal", "Something went wrong. Try again.") };
        }
        calls.push({ tool: name, input, ok: answer.ok });
        if (!answer.ok) return answer.error;
        if (!t.drafts) data.push({ tool: name, input, result: answer.result });
        return answer.result;
      },
      ...marked(name),
    });
  }
  tools.compute = tool({
    description:
      "Arithmetic on numbers from tool results: sum, difference, change, percent_change, ratio or share, exactly. Use it for every number you state that isn't read straight from a result.",
    inputSchema: ComputeInput,
    execute: async (input: ComputeInput) => {
      if (!take()) return over;
      heard("compute");
      const out = compute(input);
      calls.push({ tool: "compute", input, ok: out.ok });
      if (!out.ok) return refusal("invalid_request", out.error);
      computes.push({ input, result: out.result });
      return { result: out.result };
    },
    ...marked("compute"),
  });

  const messages: ModelMessage[] = [
    ...req.history.slice(-limits.history).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: req.question },
  ];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let text: string;
  let finished: boolean;
  try {
    const result = await generateText({
      model: req.model,
      system: req.system,
      messages,
      tools,
      // Past the limit the model may only answer; a step or two of slack ends a model that won't.
      prepareStep: () => (spent() ? { toolChoice: "none" as const } : {}),
      stopWhen: isStepCount(limits.toolCalls + 2),
      maxOutputTokens: limits.maxOutputTokens,
      timeout: limits.timeoutMs,
      ...(req.abortSignal ? { abortSignal: req.abortSignal } : {}),
      // Counted step by step, so a turn that fails or stops part way still counts what it used.
      onStepFinish: (step) => {
        usage.inputTokens += step.usage.inputTokens ?? 0;
        usage.outputTokens += step.usage.outputTokens ?? 0;
      },
    });
    // Postgres refuses NUL in text: take it out before the check, so its spans match what's saved.
    text = result.text.replaceAll("\u0000", "").trim();
    // An answer cut off at the length limit, or filtered, isn't one. Others ("other" from some
    // OpenAI-compatible servers) are.
    finished = !UNFINISHED.has(result.finishReason) && text.length > 0;
  } catch (error) {
    // Past the limit the model was told to answer, and called a tool again: no answer in time.
    if (ToolChoiceViolationError.isInstance(error)) {
      return { outcome: "stopped", text: "", toolCalls: calls, check: null, usage };
    }
    return {
      outcome: "failed",
      text: "",
      toolCalls: calls,
      check: null,
      usage,
      error: describeProviderError(error),
    };
  }
  if (!finished) return { outcome: "stopped", text, toolCalls: calls, check: null, usage };

  let check: CheckResult;
  let fresh: { results: unknown[]; stale: boolean };
  try {
    fresh = await rerun(req.tools, data);
    check = checkNumbers({
      text,
      typed,
      results: fresh.results,
      computes,
      ...(req.metricWords ? { metricWords: req.metricWords } : {}),
    });
  } catch (error) {
    // An answer that can't be checked isn't shown; what the turn used still counts.
    req.report?.(error);
    return {
      outcome: "failed",
      text: "",
      toolCalls: calls,
      check: null,
      usage,
      error: { kind: "unknown", message: "Backcast couldn't check the answer's numbers." },
    };
  }
  return {
    outcome: "answered",
    text,
    toolCalls: calls,
    check: { ...check, stale: fresh.stale },
    usage,
  };
}

/**
 * Runs the turn's data calls again, with the same input and as the same reader. The check reads
 * the fresh results; a result that changed, or a call that no longer answers, marks it stale.
 */
async function rerun(
  tools: Readonly<Record<string, DataTool>>,
  data: readonly { tool: string; input: unknown; result: unknown }[],
): Promise<{ results: unknown[]; stale: boolean }> {
  const results: unknown[] = [];
  let stale = false;
  for (const call of data) {
    const t = tools[call.tool];
    try {
      const answer = t ? await t.run(call.input) : null;
      if (!answer?.ok) {
        stale = true;
        continue;
      }
      if (
        JSON.stringify(withoutTimes(answer.result)) !== JSON.stringify(withoutTimes(call.result))
      ) {
        stale = true;
      }
      results.push(answer.result);
    } catch {
      stale = true;
    }
  }
  return { results, stale };
}

/**
 * A result without its instants (`last_synced_at` and the like), which move with every sync while
 * the numbers stay: only a change in the data makes an answer stale.
 */
function withoutTimes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTimes);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !k.endsWith("_at"))
        .map(([k, v]) => [k, withoutTimes(v)]),
    );
  }
  return value;
}
