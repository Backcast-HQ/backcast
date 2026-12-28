"use server";

import { streamsToReset } from "@backcast/connectors-sdk";
import { connector as semrush, isSemrushDatabase } from "@backcast/connector-semrush";
import { getConnectionSettings, setConnectionConfig, setSeoCompetitors } from "@backcast/db";
import { redirect } from "next/navigation";
import { z } from "zod";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { parseCompetitors } from "../../../../../../../../../lib/seo-settings.ts";
import { asError, workspaceAction } from "../../../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";
import { type ActionResult } from "../../../../../../../../../lib/action-result.ts";

export interface SeoSettingsState extends ActionResult {
  /** What was typed, kept so a refused save loses nothing. */
  competitors?: string;
}

const form = z.object({
  slug: z.string().min(1),
  brandId: z.uuid(),
  connectionId: z.uuid(),
  market: z.string().max(40),
  competitors: z.string().max(5000),
});

const NOT_FOUND = "That Semrush connection wasn't found.";

/**
 * Saves a Semrush connection's market and the brand's competitors (ADR 0022, settled answer 6),
 * which every SEO connection of the brand reads. Owners and admins only, checked here. A change
 * reads the monthly figures' history again.
 */
export const saveSeoSettingsAction = workspaceAction(
  asError,
  async function saveSeoSettingsAction(
    _prev: SeoSettingsState,
    data: FormData,
  ): Promise<SeoSettingsState> {
    const parsed = form.safeParse(Object.fromEntries(data));
    if (!parsed.success) return { error: NOT_FOUND };
    const { slug, brandId, connectionId, market } = parsed.data;
    const typed = parsed.data.competitors;
    if (!isSemrushDatabase(market)) return { error: "Choose a market.", competitors: typed };
    const competitors = parseCompetitors(typed);
    if ("error" in competitors) return { error: competitors.error, competitors: typed };
    const ctx = await requireWorkspace(slug);
    const saved = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      const found = await getConnectionSettings(tx, brandId, connectionId);
      if (!found || found.provider !== "semrush") return "missing" as const;
      if (competitors.domains.includes(String(found.config.domain))) return "own" as const;
      const resetStreams = (before: Record<string, unknown>, after: Record<string, unknown>) =>
        streamsToReset(semrush, before, after);
      await setConnectionConfig(tx, brandId, connectionId, { market }, { resetStreams });
      const ok = await setSeoCompetitors(tx, brandId, competitors.domains, {
        resetStreams: (provider) => (provider === "semrush" ? resetStreams : undefined),
      });
      return ok ? ("saved" as const) : ("missing" as const);
    });
    if (saved === "forbidden") {
      return { error: "Only owners and admins can change connections.", competitors: typed };
    }
    if (saved === "own") {
      return {
        error: "The brand's own domain can't be one of its competitors.",
        competitors: typed,
      };
    }
    if (saved === "missing") return { error: NOT_FOUND, competitors: typed };
    redirect(workspacePath(slug, `/b/${brandId}/connections#connection-${connectionId}`));
  },
  { operateAs: "write" },
);
