// "Test connection" on the AI settings page (ADR 0024): one short generation that asks the model to
// call a tool, so it shows both that the provider answers and that the model can call tools, which
// the assistant needs. Nothing is saved, and only a safe message comes back.
import { generateText, tool, ToolChoiceViolationError, type LanguageModel } from "ai";
import { z } from "zod";
import { describeProviderError, type ProviderFailure } from "./errors.ts";

export type ConnectionTest = { ok: true; tools: boolean } | ({ ok: false } & ProviderFailure);

/** How long the test waits for the provider. */
export const TEST_TIMEOUT_MS = 30_000;

export async function testConnection(
  model: LanguageModel,
  options: { timeoutMs?: number } = {},
): Promise<ConnectionTest> {
  try {
    const result = await generateText({
      model,
      system: "You are checking a connection. Call the report tool once, with ok set to true.",
      prompt: "Call the report tool now.",
      tools: {
        report: tool({
          description: "Reports that the connection works.",
          inputSchema: z.object({ ok: z.boolean() }),
        }),
      },
      toolChoice: "required",
      maxOutputTokens: 200,
      maxRetries: 0,
      timeout: options.timeoutMs ?? TEST_TIMEOUT_MS,
    });
    return { ok: true, tools: result.toolCalls.some((c) => c.toolName === "report") };
  } catch (error) {
    // The provider answered, but with text instead of the tool call it was asked for.
    if (ToolChoiceViolationError.isInstance(error)) return { ok: true, tools: false };
    return { ok: false, ...describeProviderError(error) };
  }
}
