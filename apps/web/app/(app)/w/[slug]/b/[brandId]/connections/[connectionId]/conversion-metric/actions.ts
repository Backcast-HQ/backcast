"use server";

import { getConnectionSettings, setConnectionConfig } from "@backcast/db";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { failureMessage } from "../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { metricChoices } from "../../../../../../../../../lib/klaviyo-metrics.ts";
import { asError, workspaceAction } from "../../../../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";
import { type ActionResult } from "../../../../../../../../../lib/action-result.ts";

const form = z.object({
  slug: z.string().min(1),
  brandId: z.uuid(),
  connectionId: z.uuid(),
  // Empty: the account's "Placed Order", as when none is chosen.
  // Missing: the select still shows a metric Klaviyo no longer has, which can't be sent.
  metricId: z.string().max(100).optional(),
});

const NOT_FOUND = "That Klaviyo connection wasn't found.";

/**
 * Sets the metric a Klaviyo connection's reports count as a conversion, from the account's own
 * metrics listed again here (a server action can be called with anything). Owners and admins only,
 * checked here. A change reads the connection's history again under the new metric.
 */
export const setConversionMetricAction = workspaceAction(
  asError,
  async function setConversionMetricAction(
    _prev: ActionResult,
    data: FormData,
  ): Promise<ActionResult> {
    const parsed = form.safeParse(Object.fromEntries(data));
    if (!parsed.success) return { error: NOT_FOUND };
    const { slug, brandId, connectionId, metricId } = parsed.data;
    if (metricId === undefined) return { error: "Choose a metric." };
    const ctx = await requireWorkspace(slug);
    const found = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return "forbidden" as const;
      return getConnectionSettings(tx, brandId, connectionId);
    });
    if (found === "forbidden") return { error: "Only owners and admins can change connections." };
    if (!found || found.provider !== "klaviyo") return { error: NOT_FOUND };
    try {
      const { metrics, fallback } = await metricChoices(connectDeps(ctx), found.loginIds);
      if (metricId === "" && !fallback) {
        return {
          error: "This account has no Placed Order metric: choose the one that counts orders.",
        };
      }
      if (metricId !== "" && !metrics.some((m) => m.id === metricId)) {
        return { error: "Klaviyo doesn't list that metric for this account any more." };
      }
    } catch (error) {
      unstable_rethrow(error);
      logFailure("list metrics", "klaviyo", error);
      return { error: failureMessage(error, "Klaviyo") };
    }
    const saved = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageConnections(role)) return false;
      return setConnectionConfig(tx, brandId, connectionId, {
        conversionMetricId: metricId === "" ? undefined : metricId,
      });
    });
    if (!saved) return { error: NOT_FOUND };
    redirect(workspacePath(slug, `/b/${brandId}/connections#connection-${connectionId}`));
  },
  { operateAs: "write" },
);
