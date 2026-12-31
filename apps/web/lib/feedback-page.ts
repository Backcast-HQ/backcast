// The page someone sends feedback from (plugin-api: feedback), as the menu's link carries it. No
// server-only import: the link is made in the browser.
import type { FeedbackContext } from "@backcast/plugin-api";

/** A self-hosted install's feedback: a public issue, which the person writes themselves. */
export const FEEDBACK_ISSUES = "https://github.com/Backcast-HQ/backcast/issues/new/choose";

const MAX = 300;
/** Our own addresses: ids and plain words. Anything else isn't a page of the app. */
const PAGE = /^(?:\/[A-Za-z0-9_-]+)+$/;
const ID = "([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})";
const BRAND = new RegExp(`^/b/${ID}(?:/|$)`);
const REPORT = new RegExp(`^/b/${ID}/reports/${ID}(?:/|$)`);

/** The path inside the workspace, wherever it's served: "/b/<id>/reports" for "/w/acme/b/<id>/reports". */
export function pageInWorkspace(pathname: string, slug: string): string {
  const home = `/w/${slug}`;
  if (pathname === home) return "/";
  return pathname.startsWith(`${home}/`) ? pathname.slice(home.length) : pathname;
}

/** What the page is, from a path alone: never a query, nor text someone typed as an address. */
export function feedbackPage(
  from: unknown,
): Pick<FeedbackContext, "page" | "brandId" | "reportId"> {
  if (typeof from !== "string" || from.length > MAX || !PAGE.test(from)) return { page: "/" };
  const brandId = BRAND.exec(from)?.[1];
  const reportId = REPORT.exec(from)?.[2];
  return { page: from, ...(brandId ? { brandId } : {}), ...(reportId ? { reportId } : {}) };
}
