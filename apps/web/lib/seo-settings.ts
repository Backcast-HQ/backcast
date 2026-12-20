// A Semrush connection's SEO settings (ADR 0022): the competitor domains saved on the brand, as
// typed, and what the connection costs to read, in words. No database here.
import { normalizeDomain, unitEstimate } from "@backcast/connector-semrush";
import { MAX_SEO_COMPETITORS } from "@backcast/db";

/** The competitor domains typed one per line (or split by commas), each normalized once. */
export function parseCompetitors(text: string): { domains: string[] } | { error: string } {
  const domains: string[] = [];
  for (const part of text.split("\n").flatMap((line) => line.split(","))) {
    if (part.trim() === "") continue;
    const domain = normalizeDomain(part);
    if (domain === null) {
      return { error: `"${part.trim().slice(0, 80)}" isn't a domain such as example.com.` };
    }
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length > MAX_SEO_COMPETITORS) {
    return { error: `A brand keeps at most ${MAX_SEO_COMPETITORS} competitors.` };
  }
  return { domains };
}

const units = (n: number, locale?: string) => new Intl.NumberFormat(locale ?? "en-US").format(n);

/**
 * What the connection spends, in a sentence or two: each week, and once for history, for its
 * domains and the keywords its tracking campaigns follow as last read.
 */
export function unitEstimateWords(
  opts: { competitors: number; keywords: number; campaigns: number },
  locale?: string,
): string {
  const domains = 1 + opts.competitors;
  const { weekly, history } = unitEstimate({
    domains,
    keywords: opts.keywords,
    projects: opts.keywords > 0 ? Math.max(1, opts.campaigns) : 0,
  });
  const reading = `${domains} ${domains === 1 ? "domain" : "domains"}`;
  const tracked =
    opts.keywords > 0
      ? ` and ${units(opts.keywords, locale)} tracked ${opts.keywords === 1 ? "keyword" : "keywords"}`
      : "";
  const ranking =
    opts.keywords > 0
      ? ""
      : " Rankings add 100 units for each tracked keyword, once Semrush lists the domain's Position Tracking campaigns.";
  return `About ${units(weekly, locale)} API units a week, and ${units(history, locale)} once for history, for ${reading}${tracked}. Backlink points can come weekly, which can raise their part up to four times.${ranking}`;
}
