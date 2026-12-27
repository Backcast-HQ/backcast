import {
  asPerson,
  getBrand,
  listBrandConnections,
  listBrandNotes,
  openAiDraft,
} from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import {
  NotesManager,
  type NoteDraftView,
  type NoteRow,
} from "../../../../../../../components/flags/notes-manager.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { canShareNotes } from "../../../../../../../lib/notes.ts";
import { providerName } from "../../../../../../../lib/connections.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { draftBy } from "../../../../../../../lib/metric-drafts.ts";
import { formatDays, todayIn } from "../../../../../../../lib/overview.ts";
import { readOnly } from "../../../../../../../lib/workspace-access.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Notes" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * A brand's notes (ADR 0053): text pinned to a day or a run of days, shown as a flag on its charts.
 * Every member writes them; each is internal unless an owner or admin marks it shared. An assistant's note draft opens
 * here (`?draft=`), to accept or discard.
 */
export default async function NotesPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/notes">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const query = await searchParams;
  const draftId = one(query.draft);
  const locale = pickLocale((await headers()).get("accept-language"));
  const writable = (await readOnly(ctx.workspace)) === null;
  const data = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const connections = (await listBrandConnections(tx, brandId)).filter((c) => c.inReports);
    const notes = await listBrandNotes(tx, brandId);
    let draft: NoteDraftView | "gone" | null = null;
    if (draftId && UUID.test(draftId)) {
      const open = await asPerson(tx, ctx.user.id, (p) =>
        openAiDraft(p, draftId, { userId: ctx.user.id, brandId, kind: "note" }),
      );
      draft = open
        ? {
            id: open.id,
            values: {
              date: open.payload.date,
              through: open.payload.through ?? null,
              text: open.payload.text,
              shared: open.payload.shared,
              connection_id: open.payload.connection_id ?? null,
            },
            summary: open.summary,
            by: draftBy(open),
            flags: open.checks.flagged,
          }
        : "gone";
    }
    return { brand, connections, notes, draft };
  });
  if (!data) notFound();
  const { brand, connections, notes, draft } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const label = (id: string) => {
    const c = connections.find((x) => x.id === id);
    return c ? `${c.name} · ${providerName(c.provider)}` : "a removed connection";
  };
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const rows: NoteRow[] = notes.map((n) => ({
    id: n.id,
    values: {
      date: n.date,
      through: n.through,
      text: n.text,
      shared: n.shared,
      connection_id: n.connectionId,
    },
    days: formatDays(n.date, n.through ?? n.date, locale),
    scope: n.connectionId
      ? `Only on charts of ${label(n.connectionId)}${n.campaignId ? `, campaign ${n.campaignId}` : ""}`
      : "On every chart",
    by: `${n.createdBy ?? "A former member"}, ${when.format(n.createdAt)}`,
  }));
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}
          </Link>
        }
        title="Notes"
      />
      <p className="max-w-prose text-sm text-text-2">
        A note marks a day, or a run of days, on the brand&apos;s charts, like an annotation in
        Google Analytics: a sale, a site change, a launch. Notes are internal unless an owner or
        admin marks one shared, which shows it to anyone the brand reports to. Campaign changes,
        creative launches and posts are flagged on the charts by themselves.
      </p>
      <NotesManager
        slug={ctx.workspace.slug}
        brandId={brand.id}
        notes={rows}
        connections={connections.map((c) => ({ id: c.id, label: label(c.id) }))}
        today={todayIn(brand.reportingTimeZone, appNow())}
        draft={draft}
        canWrite={writable}
        canShare={canShareNotes(ctx.workspace.role)}
      />
    </div>
  );
}
