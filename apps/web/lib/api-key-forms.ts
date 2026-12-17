// The API keys forms' rules: who may use them and what they accept. No database here, so the
// browser's form can share the constants.
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";

/** Owners and admins make and revoke keys; members only see the list. */
export function canManageApiKeys(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/** Every brand in the workspace. Otherwise a brand's id. */
export const ALL_BRANDS = "all";

export const NewKeyForm = z.object({
  slug: z.string().min(1).max(200),
  name: z
    .string()
    .trim()
    .min(1, "Give the key a name.")
    .max(200, "Keep the name to 200 characters."),
  scope: z.union([z.literal(ALL_BRANDS), z.uuid()], "Pick what the key can read."),
  // Absent when the form doesn't offer it (a key for one brand): shared targets only.
  visibility: z.enum(["shared", "internal"]).default("shared"),
});

export const RevokeKeyForm = z.object({
  slug: z.string().min(1).max(200),
  keyId: z.string().regex(/^[a-z0-9]{16}$/),
});

export type NewKeyInput = Omit<z.infer<typeof NewKeyForm>, "slug">;
export type KeyField = "name" | "scope" | "visibility";

/** Turning MCP on: what its key reads, as for any key. Its name is always "MCP". */
export const McpOnForm = NewKeyForm.omit({ name: true }).extend({
  // Can draft (ADR 0037): a ticked checkbox posts "on"; unticked, nothing.
  draft: z
    .literal("on")
    .optional()
    .transform((v) => v === "on"),
});

/** Making a new MCP key, or turning MCP off: only the workspace. */
export const McpForm = z.object({ slug: z.string().min(1).max(200) });
