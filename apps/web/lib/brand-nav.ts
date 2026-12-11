import type { NavItem } from "./nav.ts";

/** A brand the person can open, as the sidebar's switcher lists it. */
export interface NavBrand {
  id: string;
  /** As the team named it: shown as text, never markup. */
  name: string;
  /** Its Overview: `/w/<slug>/b/<id>`, or `/b/<id>` on a workspace's own host. */
  href: string;
}

/** The brand pages that are behind a flag, and whether each flag is on. */
export interface BrandPageFlags {
  /** BACKCAST_REPORT_BUILDER: saved reports. */
  reports: boolean;
}

type BrandPage = Omit<NavItem, "href"> & { sub: string; flag?: keyof BrandPageFlags };

/**
 * A brand's pages, in sidebar order, in three runs: what the brand's results are (Overview, saved
 * reports, the monthly report, and the assistant to ask about them), the work being measured (efforts and the engagements they roll up
 * to), and how the brand is set up (what counts, how campaigns group, where data comes from, who
 * sees it, the brand itself). Ten items in one list are hard to scan; three short runs read by
 * shape, without a second tier of headings under the brand's name.
 */
const GROUPS: readonly (readonly BrandPage[])[] = [
  [
    { sub: "", label: "Overview", icon: "overview", exact: true },
    { sub: "/reports", label: "Reports", icon: "report", flag: "reports" },
    { sub: "/report", label: "Report", icon: "calendar" },
    { sub: "/assistant", label: "Assistant", icon: "spark" },
  ],
  [
    { sub: "/efforts", label: "Efforts", icon: "trend" },
    { sub: "/engagements", label: "Engagements", icon: "target" },
  ],
  [
    { sub: "/conversions", label: "Conversions", icon: "check" },
    { sub: "/fields", label: "Fields", icon: "filter" },
    { sub: "/connections", label: "Connections", icon: "warehouse" },
    { sub: "/sharing", label: "Sharing", icon: "share" },
    { sub: "/settings", label: "Settings", icon: "settings" },
  ],
];

const shown = (flags: BrandPageFlags) => (page: BrandPage) =>
  page.flag === undefined || flags[page.flag];

/** One brand's pages as nav items, grouped, with the flag-gated ones only when their flag is on. */
export function brandPages(brandHref: string, flags: BrandPageFlags): NavItem[][] {
  return GROUPS.map((group) =>
    group.filter(shown(flags)).map(({ sub, flag: _, ...item }) => ({
      ...item,
      href: `${brandHref}${sub}`,
    })),
  );
}

const trim = (path: string) => (path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path);

/** The brand whose pages the path is on, if it's one of these. */
export function currentBrand(pathname: string, brands: readonly NavBrand[]): NavBrand | undefined {
  const path = trim(pathname);
  return brands.find((b) => path === b.href || path.startsWith(`${b.href}/`));
}

/**
 * Where choosing `next` in the switcher goes from `pathname`: the same page of the other brand
 * when it has one (a page under it, such as one engagement or one saved report, goes to its list,
 * since the other brand doesn't have that one), and otherwise its Overview.
 */
export function switchBrandHref(
  pathname: string,
  from: NavBrand | undefined,
  next: NavBrand,
  flags: BrandPageFlags,
): string {
  if (!from) return next.href;
  const rest = trim(pathname).slice(from.href.length);
  const first = /^\/[^/]+/.exec(rest)?.[0] ?? "";
  const keep = GROUPS.flat().some((page) => page.sub === first && shown(flags)(page));
  return keep ? `${next.href}${first}` : next.href;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** Whether a brand matches what's typed in the switcher: any part of its name, any case or accent. */
export function matchesBrand(brand: Pick<NavBrand, "name">, query: string): boolean {
  const q = fold(query.trim());
  return q === "" || fold(brand.name).includes(q);
}
