import { Logo } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import type { NavItem } from "../lib/nav.ts";
import { MobileNav } from "./mobile-nav.tsx";
import { NavLinks } from "./nav-links.tsx";
import { ThemeToggle } from "./theme-toggle.tsx";

export interface AppShellProps {
  nav: readonly NavItem[];
  /** Above the nav: the workspace or brand switcher. */
  context?: ReactNode;
  /** Below the nav: the brand switcher and the open brand's pages. */
  sections?: ReactNode;
  /** Below the nav, above the theme toggle: the account menu. */
  account?: ReactNode;
  /** The very foot of the menu, under the theme toggle: the running version. */
  footer?: ReactNode;
  /** Whose app it is, in place of Backcast's logo: a host's frame (ADR 0063), with its name. */
  mark?: { node: ReactNode; name: string } | null;
  /** Where the logo goes: "/", or the shared host's workspace list with workspace subdomains. */
  home?: string;
  children: ReactNode;
}

/**
 * The signed-in layout (kit: Dashboard). Phones get a top bar with a menu; from 1024 px the menu
 * becomes a 232 px sidebar.
 */
export function AppShell({
  nav,
  context,
  sections,
  account,
  footer,
  mark = null,
  home = "/",
  children,
}: AppShellProps) {
  const homeLabel = `${mark?.name ?? "Backcast"} home`;
  const menu = (
    <>
      {context}
      <NavLinks items={nav} label="Main" />
      {sections}
      <div className="mt-auto flex flex-col gap-1">
        {account}
        <ThemeToggle />
        {footer}
      </div>
    </>
  );
  return (
    <div className="lg:flex lg:min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header
        data-top-bar
        className="sticky top-0 z-30 flex h-14 print:hidden items-center justify-between border-b border-border bg-sidebar pr-1.5 pl-4 lg:hidden"
      >
        <Link href={home} aria-label={homeLabel} className="min-w-0">
          {mark ? mark.node : <Logo markSize={26} className="text-[22px]" />}
        </Link>
        <MobileNav>{menu}</MobileNav>
      </header>
      {/* The column fills the page's whole height, however long, so its background never stops
          partway down; the menu inside sticks to the viewport and scrolls on its own if taller. */}
      <aside className="hidden w-[232px] shrink-0 self-stretch border-r border-border bg-sidebar print:hidden lg:block">
        <div className="sticky top-0 flex h-dvh flex-col gap-[22px] overflow-y-auto px-3.5 py-5">
          <Link href={home} aria-label={homeLabel} className="min-w-0 px-1.5">
            {mark ? mark.node : <Logo />}
          </Link>
          {menu}
        </div>
      </aside>
      <main
        id="main"
        className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-col gap-5 px-4 pt-5 pb-10 sm:px-6 lg:px-8 lg:pt-6"
      >
        {children}
      </main>
    </div>
  );
}

/** The page heading block: a small line of context over a Schibsted heading. */
export function PageHeader({
  eyebrow,
  title,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow ? <div className="text-[13px] text-muted">{eyebrow}</div> : null}
        <h1 className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] sm:text-[32px]">
          {title}
        </h1>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </div>
  );
}
