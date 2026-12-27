import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for an OpenAI-compatible model server (Ollama, LM Studio, vLLM), started by a spec on
// a free port on this machine, so the app's AI settings can be tested end to end with no real
// provider. The app reaches it as a local model on 127.0.0.1, which the Playwright config lists in
// BACKCAST_AI_EGRESS_ALLOW.
//
// It answers POST /v1/chat/completions by the model's name:
// - `e2e-tools`: calls the tool it was offered (the connection test's `report`).
// - `e2e-text`: answers in words, calling no tool.
// - `e2e-chat`: the assistant's chat. First reads the brand with `list_brands`; once a tool result
//   is in the conversation, answers in words with a number no tool returned, which the check flags.
// - `local-model`: the same, but answers with DOCS_ANSWER, which has no number, for the docs pictures.
// - `e2e-sum`: asks `query_metrics` for Google Ads' and Meta Ads' spend over last month, adds the
//   two with `compute`, and states the sum as ad spend: a number made by adding sources, which the
//   check flags (ADR 0042).
// - `e2e-draft`: drafts a custom metric (ADR 0037) from the cost per click template over Google
//   Ads, keyed by the first `e2edrafts_…` word in the question, then says it's waiting, with no
//   number. Without draft_custom_metric among its tools, it says it can't draft. Asked with an
//   `e2eld_…` word instead, it drafts a new lookup of GA4's event names keyed by it, naming two.
//   Asked with "engagement <id>", it drafts a target on that engagement: Meta's spend to stay
//   below 9000 each month from December 1.
// - anything else: 404, as a server that doesn't have the model.
// A request whose key contains "bad" gets a 401 that repeats the key, as some providers do, so a
// spec can check the key never reaches the page.

export interface FakeOpenAI {
  baseUrl: string;
  /** The Authorization header of every request, in order. */
  authorizations: string[];
  /** The system message of every chat request, in order. */
  systems: string[];
  close: () => Promise<void>;
}

interface ChatRequest {
  model?: string;
  tools?: { function?: { name?: string } }[];
  messages?: { role?: string; content?: unknown }[];
}

/** The `e2e-chat` model's answer, with a number no tool returned. */
export const CHAT_ANSWER = "The brand is read. It had 4242 orders last month, by my reckoning.";

/** The `local-model` model's answer: what the assistant can do, with no number to check. */
export const DOCS_ANSWER =
  "I can read this brand's numbers from the metric catalog: revenue, orders, spend, ROAS and the rest, for any period, against the period before or the brand's targets. Ask me, for example, how last month's revenue compares with the month before.";

const json = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });

/** A tool result's JSON, out of the `<backcast-data>` element it reaches the model in. */
function toolResult(content: unknown): Record<string, unknown> {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  const inner = /<backcast-data[^>]*>([\s\S]*)<\/backcast-data>/.exec(text)?.[1] ?? "{}";
  return JSON.parse(inner) as Record<string, unknown>;
}

/** The brand's id and today, from the system prompt's brand data. */
function brandOf(req: ChatRequest): { id: string; today: string } {
  const system = req.messages?.find((m) => m.role === "system")?.content;
  const text = typeof system === "string" ? system : "";
  return {
    id: /"id":"([0-9a-f-]{36})"/.exec(text)?.[1] ?? "",
    today: /"today":"(\d{4}-\d{2}-\d{2})"/.exec(text)?.[1] ?? "",
  };
}

/** Last month's first and last days, from today. */
function lastMonth(today: string): { from: string; to: string } {
  const first = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const to = new Date(first.getTime() - 86_400_000);
  return { from: `${to.toISOString().slice(0, 7)}-01`, to: to.toISOString().slice(0, 10) };
}

/** The `e2e-sum` model's next message, from the tool results so far. */
function sumStep(req: ChatRequest): Record<string, unknown> {
  const results = (req.messages ?? []).filter((m) => m.role === "tool");
  const brand = brandOf(req);
  const keys = ["spend@google-ads", "spend@meta-ads"];
  const call = (name: string, args: unknown) => ({
    role: "assistant",
    content: null,
    tool_calls: [
      { id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
    ],
  });
  if (results.length === 0) {
    return call("query_metrics", {
      brand_id: brand.id,
      metrics: keys,
      ...lastMonth(brand.today),
      granularity: "total",
    });
  }
  if (results.length === 1) {
    const rows = (toolResult(results[0]?.content).rows ?? []) as {
      values: Record<string, string>;
    }[];
    const values = keys.map((k) => rows[0]?.values[k] ?? "0");
    return call("compute", { op: "sum", values });
  }
  const sum = toolResult(results[1]?.content).result ?? "0";
  return { role: "assistant", content: `You spent $${String(sum)} on ads last month.` };
}

/** What the `e2e-draft` model answers once its draft is made, with no number to check. */
export const DRAFT_ANSWER = "A draft is waiting for you below.";

/** The `e2e-draft` model's next message. */
function draftStep(req: ChatRequest): Record<string, unknown> {
  const offered = req.tools?.some((t) => t.function?.name === "draft_custom_metric") ?? false;
  if (!offered) return { role: "assistant", content: "I can't draft metrics for you." };
  if (req.messages?.some((m) => m.role === "tool")) {
    return { role: "assistant", content: DRAFT_ANSWER };
  }
  const asked = [...(req.messages ?? [])].reverse().find((m) => m.role === "user")?.content;
  const engagement = /\bengagement ([0-9a-f-]{36})\b/.exec(
    typeof asked === "string" ? asked : "",
  )?.[1];
  if (engagement) {
    const target = {
      brand_id: brandOf(req).id,
      summary: "A ceiling on Meta's spend, as last month ran high.",
      engagement_id: engagement,
      metric: "spend@meta-ads",
      rule: "stay_below",
      period: "month",
      value: "9000",
      valid_from: "2026-12-01",
    };
    return {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_draft",
          type: "function",
          function: { name: "draft_target", arguments: JSON.stringify(target) },
        },
      ],
    };
  }
  const fieldKey = /\b(e2efda_[a-z0-9_]+)\b/.exec(typeof asked === "string" ? asked : "")?.[1];
  if (fieldKey) {
    const field = {
      brand_id: brandOf(req).id,
      summary: "Sorts campaigns into brand search, paid social and the rest.",
      key: fieldKey,
      label: `E2E drafts ${fieldKey}`,
      rules: [
        {
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
          then: { value: "Brand search" },
        },
      ],
      fallback: { value: "Other" },
    };
    return {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_draft",
          type: "function",
          function: { name: "draft_field", arguments: JSON.stringify(field) },
        },
      ],
    };
  }
  const lookupKey = /\b(e2eld_[a-z0-9_]+)\b/.exec(typeof asked === "string" ? asked : "")?.[1];
  if (lookupKey) {
    const lookup = {
      brand_id: brandOf(req).id,
      summary: "Names the two events the funnel reads most.",
      key: lookupKey,
      label: `E2E drafts ${lookupKey}`,
      source: "ga4",
      dimension: "web.event_name",
      entries: [
        { key: "generate_lead", value: "Lead form" },
        { key: "page_view", value: "Page view" },
      ],
    };
    return {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_draft",
          type: "function",
          function: { name: "draft_lookup", arguments: JSON.stringify(lookup) },
        },
      ],
    };
  }
  const key = /\b(e2edrafts_[a-z0-9_]+)\b/.exec(typeof asked === "string" ? asked : "")?.[1];
  const args = {
    brand_id: brandOf(req).id,
    summary: "Cost per click on Google Ads: its spend over its clicks.",
    template: { id: "cpc_ad_platforms", platforms: ["google-ads"] },
    ...(key ? { key, label: `E2E drafts ${key}` } : {}),
  };
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: "call_draft",
        type: "function",
        function: { name: "draft_custom_metric", arguments: JSON.stringify(args) },
      },
    ],
  };
}

function answer(req: ChatRequest, authorization: string): { status: number; body: string } {
  if (authorization.includes("bad")) {
    return json(401, {
      error: { message: `Incorrect API key provided: ${authorization.replace(/^Bearer /, "")}` },
    });
  }
  const base = { id: "chatcmpl-e2e", object: "chat.completion", created: 0, model: req.model };
  const usage = { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 };
  if (req.model === "e2e-tools") {
    const name = req.tools?.[0]?.function?.name ?? "report";
    return json(200, {
      ...base,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_e2e",
                type: "function",
                function: { name, arguments: '{"ok":true}' },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage,
    });
  }
  if (req.model === "e2e-chat" || req.model === "local-model") {
    const read = req.messages?.some((m) => m.role === "tool") ?? false;
    const message = read
      ? { role: "assistant", content: req.model === "local-model" ? DOCS_ANSWER : CHAT_ANSWER }
      : {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_brand",
              type: "function",
              function: { name: "list_brands", arguments: "{}" },
            },
          ],
        };
    return json(200, {
      ...base,
      choices: [{ index: 0, message, finish_reason: read ? "stop" : "tool_calls" }],
      usage,
    });
  }
  if (req.model === "e2e-sum") {
    const message = sumStep(req);
    return json(200, {
      ...base,
      choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
      usage,
    });
  }
  if (req.model === "e2e-draft") {
    const message = draftStep(req);
    return json(200, {
      ...base,
      choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
      usage,
    });
  }
  if (req.model === "e2e-text") {
    return json(200, {
      ...base,
      choices: [
        { index: 0, message: { role: "assistant", content: "Hello." }, finish_reason: "stop" },
      ],
      usage,
    });
  }
  return json(404, { error: { message: `model "${req.model}" not found` } });
}

export async function startFakeOpenAI(): Promise<FakeOpenAI> {
  const authorizations: string[] = [];
  const systems: string[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const authorization = req.headers.authorization ?? "";
      authorizations.push(authorization);
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      let body: ChatRequest = {};
      try {
        body = JSON.parse(raw) as ChatRequest;
      } catch {
        // Answered as a model it doesn't have.
      }
      const system = body.messages?.find((m) => m.role === "system")?.content;
      if (typeof system === "string") systems.push(system);
      const { status, body: out } = answer(body, authorization);
      res.writeHead(status, { "content-type": "application/json" }).end(out);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    authorizations,
    systems,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
