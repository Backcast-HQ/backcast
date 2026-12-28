import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PageHeader } from "../../../components/app-shell.tsx";
import { OverviewBody } from "../../../components/overview-body.tsx";
import { PrintButton, PrintInLight } from "../../../components/print-button.tsx";
import { PrintReady } from "../../../components/print-ready.tsx";
import { ReportBody } from "../../../components/report-body.tsx";
import { ReportControls } from "../../../components/report-controls.tsx";
import { SavedReportBody } from "../../../components/reports/saved-report-body.tsx";
import { SharedFrame } from "../../../components/shared-frame.tsx";
import { ViewControls } from "../../../components/view-controls.tsx";
import { appNow } from "../../../lib/clock.ts";
import { getDb, getSystemDb } from "../../../lib/db.ts";
import { askFrame } from "../../../lib/frame.ts";
import { pickLocale } from "../../../lib/locale.ts";
import { monthLabel, recentMonths } from "../../../lib/report.ts";
import { asksForPaper, openShareLink, type ReaderParams } from "../../../lib/shared-view.ts";
import { currentCustomHost } from "../../../lib/workspace-session.ts";

// The token is the whole of the access: never sent on to another site, never indexed. The proxy
// also sets these as headers, with no-store and a rate limit.
const PRIVATE: Pick<Metadata, "robots" | "referrer"> = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * One request's view of a link, read once for both the title and the page, so it's counted once.
 * The reader's choices are the URL's parameters; only the view's interactive controls are read.
 */
const open = cache(async (token: string, query: string) => {
  const given: ReaderParams = Object.fromEntries(new URLSearchParams(query));
  // Printed by a renderer (ADR 0059): the whole report, every page in order.
  const params = asksForPaper(given) ? { ...given, pages: "all" } : given;
  // On a custom domain, only that workspace's links open.
  const only = (await currentCustomHost())?.workspaceId ?? null;
  return openShareLink({ db: getDb(), system: getSystemDb() }, token, appNow(), params, only);
});

async function load({ params, searchParams }: PageProps<"/r/[token]">) {
  const { token } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    const one = Array.isArray(value) ? value[0] : value;
    if (one !== undefined) query.set(key, one);
  }
  return open(token, query.toString());
}

export async function generateMetadata(props: PageProps<"/r/[token]">): Promise<Metadata> {
  const opened = await load(props);
  if (!opened) return { title: "Link not found", ...PRIVATE };
  const { data } = opened;
  const locale = pickLocale((await headers()).get("accept-language"));
  const what =
    data.kind === "saved_report"
      ? data.report.name
      : data.kind === "brand_report"
        ? `Report: ${monthLabel(data.view.month, locale)}`
        : "Overview";
  return { title: { absolute: `${what} · ${data.brand.name}` }, ...PRIVATE };
}

/**
 * A share link's page (ADR 0020): a saved report's latest published version, or, for links made
 * before reports were shared one by one, a brand's monthly report or Overview. Read-only, for anyone
 * with the link and no account. Shared targets only, always. Every link that doesn't open (unknown,
 * wrong, revoked, expired, or for an archived brand) gets the same not-found page.
 *
 * `?print=1` lays the same view out for a renderer to print (ADR 0059): every page, in light
 * colors, with nothing to click, and `data-ready` on <body> once it's all drawn.
 */
export default async function SharedPage(props: PageProps<"/r/[token]">) {
  const opened = await load(props);
  if (!opened) notFound();
  const { data } = opened;
  const locale = pickLocale((await headers()).get("accept-language"));
  // The logos through the link's own routes, which check the token as this page does.
  const link = `/r/${encodeURIComponent((await props.params).token)}`;
  const hosted = await askFrame(
    { id: opened.scope.workspaceId, slug: opened.scope.workspaceSlug },
    { id: data.brand.id, name: data.brand.name },
  );
  const frame = hosted && { ...hosted, src: `${link}/frame-logo` };
  const logo = data.brand.logo
    ? {
        src: `${link}/logo`,
        background: data.brand.logoBackground,
      }
    : null;
  const paper = asksForPaper(await props.searchParams);
  const printing = paper ? <PrintReady /> : <PrintInLight />;

  if (data.kind === "saved_report") {
    return (
      <SharedFrame
        brand={data.brand.name}
        accent={data.brand.accentColor}
        logo={logo}
        frame={frame}
        print={paper}
      >
        <PageHeader
          eyebrow={data.brand.name}
          title={data.report.name}
          actions={paper ? undefined : <PrintButton size="sm" />}
        />
        {printing}
        <SavedReportBody
          brand={data.brand}
          definition={data.definition}
          pages={data.pages}
          all={data.all}
          choices={data.choices}
          dimensions={data.dimensions}
          locale={locale}
          picks={data.picks}
          internal={false}
          paper={paper}
        />
      </SharedFrame>
    );
  }
  if (data.kind === "brand_report") {
    const { report, view } = data;
    return (
      <SharedFrame
        brand={data.brand.name}
        accent={data.brand.accentColor}
        logo={logo}
        frame={frame}
        print={paper}
      >
        <PageHeader eyebrow={data.brand.name} title={`Report: ${monthLabel(view.month, locale)}`} />
        {printing}
        {paper ? null : (
          <ReportControls
            view={view}
            months={recentMonths(report.today)}
            locale={locale}
            internalChoice={false}
          />
        )}
        <ReportBody report={report} view={view} locale={locale} paper={paper} />
      </SharedFrame>
    );
  }
  return (
    <SharedFrame
      brand={data.brand.name}
      accent={data.brand.accentColor}
      logo={logo}
      frame={frame}
      print={paper}
    >
      <PageHeader eyebrow="Overview" title={data.brand.name} />
      {printing}
      {paper ? null : (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between print:hidden">
          <ViewControls view={data.view} />
          <PrintButton />
        </div>
      )}
      <OverviewBody data={data.overview} view={data.view} locale={locale} paper={paper} />
    </SharedFrame>
  );
}
