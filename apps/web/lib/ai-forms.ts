// The AI settings form's rules (ADR 0024): who may change them, what the form accepts, and whether
// the feature is on. No database or provider here, so the browser's form can share it.
import { PROVIDER_COPY, PROVIDERS, type Provider } from "@backcast/ai/catalog";
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";

/**
 * The assistant is in preview until its chat panel ships: off unless the server sets
 * BACKCAST_AI=on.
 */
export function aiEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BACKCAST_AI === "on";
}

/** Owners and admins see and change the settings. Checked again on the server. */
export function canManageAi(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

export type AiField = "provider" | "model" | "baseUrl" | "key" | "monthlyTokenLimit";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** The settings form as posted. The key is optional: blank keeps the saved one, when it may. */
export const AiSettingsForm = z
  .object({
    slug: z.string().min(1),
    provider: z.enum(PROVIDERS, { error: "Pick a provider." }),
    model: z.string().trim().min(1, "Enter the model's id.").max(200, "That model id is too long."),
    baseUrl: z.preprocess(
      blankToUndefined,
      z
        .string()
        .trim()
        .max(500, "That URL is too long.")
        .regex(/^https?:\/\/\S+$/i, "Enter a URL that starts with http:// or https://.")
        .optional(),
    ),
    key: z.preprocess(
      blankToUndefined,
      z.string().trim().max(2000, "That key is too long.").optional(),
    ),
    monthlyTokenLimit: z.preprocess(
      blankToUndefined,
      z.coerce
        .number({ error: "Enter a whole number of tokens." })
        .int("Enter a whole number of tokens.")
        .positive("Enter a limit above zero, or leave it blank for none.")
        .max(1e12, "That limit is too high.")
        .optional(),
    ),
  })
  .superRefine((form, ctx) => {
    if (PROVIDER_COPY[form.provider].needsBaseUrl && !form.baseUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "Enter the endpoint's base URL, such as http://localhost:11434/v1 for Ollama.",
      });
    }
  });
export type AiSettingsForm = z.infer<typeof AiSettingsForm>;

/** The base URL to save: trailing slashes trimmed, so the same endpoint compares the same. */
export function normalBaseUrl(url: string | undefined): string | null {
  return url ? url.replace(/\/+$/, "") : null;
}

/** What to say for a provider's name. */
export const providerLabel = (provider: Provider) => PROVIDER_COPY[provider].label;
