import type { ChartNotes } from "../flags/flag-row.tsx";
import { RANGE_LABELS, readControlValues, type ReadDefinition } from "@backcast/reporting";
import { cn } from "@backcast/ui";
import Link from "next/link";
import { formatDays } from "../../lib/overview.ts";
import type { FilterChoice, TabRun } from "../../lib/report-run.ts";
import { comparedDays, dimensionLabel, valueLabel } from "../../lib/report-view.ts";
import { COMPARE_LABELS, ReportControlsBar } from "./report-controls-bar.tsx";
import { ModuleGrid } from "./report-modules.tsx";

/**
 * A saved report's body (ADR 0019), as the team's page and a share link both show it: the controls
 * (pickers for the interactive ones, a plain line for the fixed), the days covered, the pages, and
 * the open page's modules, or every page in order (`pages=all`, to read or print the whole report, each
 * page on a new sheet). Everything comes from the definition and the runs; the URL only carries the
 * page (`tab`, or `pages`) and the reader's picks (`c`).
 */
export function SavedReportBody({
  brand,
  definition,
  pages,
  all,
  choices,
  dimensions,
  locale,
  picks,
  internal,
  internalToggle,
  csvHref,
  unnamedHref,
  overviewTab,
  notes,
  paper = false,
}: {
  brand: { reportingCurrency: string; reportingTimeZone: string };
  definition: ReadDefinition;
  /** The open page, or every page in order when `all`. All share the same controls. */
  pages: readonly [TabRun, ...TabRun[]];
  all: boolean;
  choices: Record<string, FilterChoice>;
  /**
   * Where an owner or admin names a lookup's values (the Fields page's lookups): the "no name yet"
   * mark links there. None for anyone else, or on a share link.
   */
  unnamedHref?: string | undefined;
  /** Custom dimensions' names, by key. */
  dimensions: ReadonlyMap<string, string>;
  locale: string | undefined;
  /** The `c` parameter as given, kept when moving between pages. */
  picks: string | undefined;
  /** Whether internal targets show: only ever on the team's own page. */
  internal: boolean;
  /** Where the team switches between shared and internal targets; none on a share link. */
  internalToggle?: string | undefined;
  csvHref?: ((moduleId: string, tabId: string) => string) | undefined;
  /** The Overview's own tab, whose charts start with creative and post flags hidden (ADR 0053). */
  overviewTab?: string | undefined;
  /** Where a note added from a chart is saved; none on a share link or a read-only workspace. */
  notes?: ChartNotes | undefined;
  /** Laid out for a renderer to print (ADR 0059): nothing to click, so no controls or page links. */
  paper?: boolean;
}) {
  const run = pages[0];
  const resolved = run.resolved;
  const dims = (key: string) => dimensionLabel(key, dimensions);
  const current = Object.fromEntries(
    definition.controls.map((c) => {
      const value =
        c.type === "date_range"
          ? (readControlValues(definition.controls, picks)[c.id] ?? c.default)
          : c.type === "compare"
            ? resolved.compare.value
            : (resolved.filters.find((f) => f.id === c.id)?.values ?? c.default);
      return [c.id, value];
    }),
  );
  const lockedText = Object.fromEntries(
    definition.controls
      .filter((c) => !c.interactive)
      .map((c) => {
        if (c.type === "date_range") {
          const days = formatDays(resolved.range.days.from, resolved.range.days.to, locale);
          const name = typeof c.default === "string" ? `${RANGE_LABELS[c.default]}, ` : "";
          return [c.id, `${c.label ?? "Dates"}: ${name}${days}`];
        }
        if (c.type === "compare") {
          return [c.id, `${c.label ?? "Compared with"}: ${COMPARE_LABELS[c.default]}`];
        }
        const picked = c.default.map((v) => valueLabel(c.dimension, v));
        return [
          c.id,
          `${c.label ?? dims(c.dimension)}: ${picked.length > 0 ? picked.join(", ") : "All"}`,
        ];
      }),
  );
  // A lookup's names first, then the raw values it has no name for yet (ADR 0043), each in order.
  const options = Object.fromEntries(
    Object.entries(choices).map(([id, { values, unnamed }]) => {
      const dimension = definition.controls.find((c) => c.id === id && c.type === "filter");
      const key = dimension && dimension.type === "filter" ? dimension.dimension : "";
      const raw = new Set<string | null>(unnamed);
      const sorted = (vs: (string | null)[]) =>
        vs
          .map((v) => ({ value: v, label: valueLabel(key, v) }))
          .sort((a, b) => a.label.localeCompare(b.label, locale));
      return [
        id,
        [
          ...sorted(values.filter((v) => !raw.has(v))),
          ...sorted(values.filter((v) => raw.has(v))).map((o) => ({ ...o, unnamed: true })),
        ],
      ];
    }),
  );
  const dimensionNames = Object.fromEntries(
    definition.controls.flatMap((c) => (c.type === "filter" ? [[c.id, dims(c.dimension)]] : [])),
  );
  const tabHref = (tabId: string | null) => {
    const p = new URLSearchParams();
    if (tabId) p.set("tab", tabId);
    else p.set("pages", "all");
    if (picks) p.set("c", picks);
    if (internal) p.set("internal", "1");
    return `?${p.toString()}`;
  };
  const compared = comparedDays(run);
  const grid = (page: TabRun) => (
    <ModuleGrid
      runs={page.modules}
      ctx={{
        currency: brand.reportingCurrency,
        timeZone: brand.reportingTimeZone,
        locale,
        internal,
        dimensions,
        csvHref: csvHref ? (moduleId) => csvHref(moduleId, page.tab.id) : undefined,
        titleLevel: all ? 3 : undefined,
        unnamedHref,
        paper,
        flagOverview: overviewTab !== undefined && page.tab.id === overviewTab,
        notes,
      }}
    />
  );
  const link = (tabId: string | null, name: string, active: boolean) => (
    <li key={tabId ?? ""}>
      <Link
        href={tabHref(tabId)}
        scroll={false}
        aria-current={active ? "page" : undefined}
        className={cn(
          "-mb-px flex h-11 items-center border-b-2 px-3 text-sm",
          active
            ? "border-action font-semibold text-text"
            : "border-transparent text-text-2 hover:text-text",
        )}
      >
        {name}
      </Link>
    </li>
  );

  return (
    <>
      {paper ? null : (
        // Keyed by the picks in the URL, so back, forward or a pasted link starts it afresh.
        <ReportControlsBar
          key={picks ?? ""}
          controls={definition.controls}
          current={current}
          options={options}
          dimensionNames={dimensionNames}
          lockedText={lockedText}
        />
      )}
      <p className="text-sm text-text-2">
        {formatDays(resolved.range.days.from, resolved.range.days.to, locale)}
        {compared ? ` compared with ${formatDays(compared.from, compared.to, locale)}` : null}
        <span className="text-muted">
          {" "}
          · {brand.reportingCurrency} · {brand.reportingTimeZone.replaceAll("_", " ")}
          {internal ? " · Includes internal targets and notes" : ""}
        </span>{" "}
        {internalToggle ? (
          <Link
            href={internalToggle}
            className="text-action underline underline-offset-2 print:hidden"
          >
            {internal ? "Show shared targets and notes only" : "Include internal targets and notes"}
          </Link>
        ) : null}
      </p>
      {definition.tabs.length > 1 && !paper ? (
        <nav
          aria-label="Report pages"
          className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 print:hidden"
        >
          <ul className="flex min-w-max gap-1 border-b border-border">
            {definition.tabs.map((t) => link(t.id, t.name, !all && t.id === run.tab.id))}
            {link(null, "All pages", all)}
          </ul>
        </nav>
      ) : null}
      {all ? (
        // A block in print, so each page's break applies in every browser (not a flex item).
        <div className="flex flex-col gap-5 print:block">
          {pages.map((page, i) => (
            <section
              key={page.tab.id}
              aria-labelledby={`page-${page.tab.id}`}
              className={cn("flex flex-col gap-3", i > 0 && "break-before-page")}
            >
              <h2 id={`page-${page.tab.id}`} className="text-lg font-semibold">
                {page.tab.name}
              </h2>
              {grid(page)}
            </section>
          ))}
        </div>
      ) : (
        <>
          <h2 className="sr-only">{run.tab.name}</h2>
          {grid(run)}
        </>
      )}
      <p className="text-xs text-muted">
        Prepared with Backcast. Days with no data show no value rather than zero.
      </p>
    </>
  );
}
