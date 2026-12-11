// The page the person asks the assistant from (ADR 0024, amended): which brand page, and the period
// it shows, read from the page's own address the way the page reads it. Pure, so it's tested
// without a database; a saved report's name is looked up by the caller, under RLS.
import { parseEffortView } from "../goals.ts";
import { parseView, rangeDays } from "../overview.ts";
import { monthSpan, parseReportView } from "../report.ts";

export interface PageContext {
  /** The page, in the menu's words. */
  name: string;
  /** The complete days the page shows, when it shows a period. */
  from?: string;
  to?: string;
  /** On a saved report: its id, for the caller to look its name up. */
  reportId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Brand pages with no period of their own, by their first path segment. */
const PAGES: Record<string, string> = {
  reports: "Reports",
  efforts: "Efforts",
  engagements: "Engagements",
  targets: "Targets",
  conversions: "Conversions",
  fields: "Fields",
  connections: "Connections",
  sharing: "Sharing",
  settings: "Settings",
};

/**
 * The page at `url` (a path with its query, as the browser shows it) on `brandId`'s pages, on
 * `today` in the brand's zone. Null for an address that isn't one of the brand's pages, so a page
 * the person didn't open is never claimed.
 */
export function readPage(url: string, brandId: string, today: string): PageContext | null {
  let parsed: URL;
  try {
    parsed = new URL(url, "http://backcast.invalid");
  } catch {
    return null;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  const at = segments.findIndex((s, i) => s === "b" && segments[i + 1] === brandId);
  if (at < 0) return null;
  const [first, second] = segments.slice(at + 2);
  const query: Record<string, string> = Object.fromEntries(parsed.searchParams);

  if (first === undefined) {
    return { name: "Overview", ...rangeDays(parseView(query).range, today) };
  }
  if (first === "report" && second === undefined) {
    return { name: "Monthly report", ...monthSpan(parseReportView(query, today).month) };
  }
  if (first === "reports" && second !== undefined && UUID.test(second)) {
    return { name: "Saved report", reportId: second.toLowerCase() };
  }
  if (first === "efforts" && second === undefined) {
    const view = parseEffortView(query);
    return view.from && view.to
      ? { name: "Efforts", from: view.from, to: view.to }
      : { name: "Efforts" };
  }
  const name = first !== undefined ? PAGES[first] : undefined;
  return name ? { name } : null;
}
