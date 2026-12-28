import { AI_DRAFT_SOURCES, AI_DRAFT_STATUSES, type AiDraftChecks } from "@backcast/core";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0040_ai_assistant/up.sql (ADR 0024). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** The providers a workspace can pick. Ollama and LM Studio are presets of openai_compatible. */
export const AI_PROVIDERS = ["anthropic", "openai", "google", "openai_compatible"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** A workspace's provider settings. The key is sealed; only the server ever opens it. */
export const aiSettings = pgTable(
  "ai_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: AI_PROVIDERS }).notNull(),
    model: text("model").notNull(),
    baseUrl: text("base_url"),
    /** Vault ciphertext. Never log it or send it to the browser. */
    sealedKey: text("sealed_key"),
    monthlyTokenLimit: bigint("monthly_token_limit", { mode: "number" }),
    /** A member of this workspace; set null (only this column) when they leave. */
    updatedBy: uuid("updated_by"),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // ON DELETE SET NULL (updated_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.updatedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);

/** A person's conversation with the assistant on one brand, private to them. */
export const aiConversations = pgTable(
  "ai_conversations",
  {
    workspaceId: uuid("workspace_id").notNull(),
    id: uuid("id").notNull(),
    userId: uuid("user_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    title: text("title").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("ai_conversations_workspace_id_id_user_id_key").on(t.workspaceId, t.id, t.userId),
    foreignKey({
      columns: [t.workspaceId, t.userId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    index("ai_conversations_recent").on(t.workspaceId, t.userId, t.brandId, t.updatedAt.desc()),
  ],
);

/** A tool call an answer made: its name and input, never its result. */
export interface StoredToolCall {
  tool: string;
  input: unknown;
}

/** One message of a conversation. */
export const aiMessages = pgTable(
  "ai_messages",
  {
    workspaceId: uuid("workspace_id").notNull(),
    id: uuid("id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    toolCalls: jsonb("tool_calls").$type<StoredToolCall[]>().notNull().default([]),
    checked: jsonb("checked").$type<Record<string, unknown>>(),
    model: text("model"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.userId],
      foreignColumns: [aiConversations.workspaceId, aiConversations.id, aiConversations.userId],
    }).onDelete("cascade"),
    index("ai_messages_conversation").on(t.workspaceId, t.conversationId, t.createdAt),
  ],
);

/** One row per answer: tokens, tools and the number check, never the text. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull(),
    userId: uuid("user_id"),
    /** The plugin that asked (ADR 0059, migration 0124), by name; then there's no person. */
    plugin: text("plugin"),
    brandId: uuid("brand_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    tools: text("tools").array().notNull().default([]),
    numbersChecked: integer("numbers_checked").notNull().default(0),
    numbersFlagged: integer("numbers_flagged").notNull().default(0),
    outcome: text("outcome", { enum: ["answered", "failed", "stopped"] }).notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    index("ai_usage_month").on(t.workspaceId, t.createdAt),
  ],
);

// Mirrors migrations/0094_ai_drafts/up.sql (ADR 0037).

/** What a write tool proposed, for a person to accept or discard in the app's own editor. */
export const aiDrafts = pgTable(
  "ai_drafts",
  {
    workspaceId: uuid("workspace_id").notNull(),
    id: uuid("id").notNull(),
    brandId: uuid("brand_id").notNull(),
    /** The person it was drafted for: only they see it until it's accepted. */
    createdBy: uuid("created_by").notNull(),
    source: text("source", { enum: AI_DRAFT_SOURCES }).notNull(),
    conversationId: uuid("conversation_id"),
    apiKeyId: text("api_key_id"),
    /** The MCP client's name as it reported it. */
    clientName: text("client_name"),
    kind: text("kind").notNull(),
    subjectId: uuid("subject_id"),
    subjectSeen: instant("subject_seen"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    summary: text("summary").notNull(),
    checks: jsonb("checks").$type<AiDraftChecks>().notNull().default({ checked: 0, flagged: [] }),
    provider: text("provider"),
    model: text("model"),
    promptVersion: text("prompt_version"),
    status: text("status", { enum: AI_DRAFT_STATUSES }).notNull().default("open"),
    edited: boolean("edited").notNull().default(false),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: instant("resolved_at"),
    resultId: uuid("result_id"),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (conversation_id) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [aiConversations.workspaceId, aiConversations.id],
    }),
    index("ai_drafts_sweep").on(t.status, t.expiresAt),
  ],
);
