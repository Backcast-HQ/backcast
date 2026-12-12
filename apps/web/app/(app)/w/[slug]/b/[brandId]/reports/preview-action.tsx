"use server";

import { headers } from "next/headers";
import type { ReactNode } from "react";
import { z } from "zod";
import { ModuleView } from "../../../../../../../components/reports/report-modules.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { formatDays } from "../../../../../../../lib/overview.ts";
import { previewTab } from "../../../../../../../lib/report-preview.ts";
import { comparedDays } from "../../../../../../../lib/report-view.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export type PreviewState =
  | {
      ok: true;
      /** The page it ran: the one asked for, or the first. */
      tabId: string;
      /** The days the page covers, and what they're compared with, in words. */
      days: string;
      /** Each module of the page as the report draws it, by module id. */
      modules: Record<string, ReactNode>;
    }
  | { ok: false; error: string; problems?: string[] };

const Ask = z.object({
  slug: z.string().min(1).max(200),
  brandId: z.uuid(),
  tabId: z.string().max(64).optional(),
  // The builder's draft, read below as a definition; capped as a save is.
  definition: z.string().max(1_000_000),
});

/**
 * The builder's live preview: one page of the draft on the page, drawn on the brand's real data
 * with each control at its default. It reads and never saves, so a read-only workspace keeps it,
 * as it keeps the report itself. Membership is checked as on any page, the brand is read under
 * RLS, and every query is compiled here for that brand.
 */
export async function previewReportAction(ask: {
  slug: string;
  brandId: string;
  tabId?: string;
  definition: string;
}): Promise<PreviewState> {
  const parsed = Ask.safeParse(ask);
  if (!parsed.success)
    return { ok: false, error: "The preview wasn't understood. Reload the page." };
  const { slug, brandId, tabId } = parsed.data;
  let draft: unknown;
  try {
    draft = JSON.parse(parsed.data.definition);
  } catch {
    return { ok: false, error: "The preview wasn't understood. Reload the page." };
  }
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const preview = await inWorkspace(ctx, (tx) =>
    previewTab(tx, { brandId, draft, tabId, now: appNow() }),
  );
  if (!preview) return { ok: false, error: "This brand isn't in this workspace." };
  if (!preview.ok) {
    return { ok: false, error: "The page can't be previewed yet.", problems: preview.problems };
  }
  const { brand, run, dimensions } = preview;
  const ctxView = {
    currency: brand.reportingCurrency,
    timeZone: brand.reportingTimeZone,
    locale,
    internal: false,
    dimensions,
  };
  const days = run.resolved.range.days;
  const compared = comparedDays(run);
  return {
    ok: true,
    tabId: run.tab.id,
    days: `${formatDays(days.from, days.to, locale)}${
      compared ? ` compared with ${formatDays(compared.from, compared.to, locale)}` : ""
    }`,
    modules: Object.fromEntries(
      run.modules.map((m) => [
        m.kind === "ready" ? m.module.id : m.id,
        <ModuleView key={m.kind === "ready" ? m.module.id : m.id} run={m} ctx={ctxView} />,
      ]),
    ),
  };
}
