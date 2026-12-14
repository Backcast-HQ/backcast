import { Badge, Logo } from "@backcast/ui";
import type { ReactNode } from "react";
import { BrandLogoImage } from "./brand-logo.tsx";
import { BrandTheme } from "./brand-theme.tsx";

/**
 * The frame around a share link's page (ADR 0020): no workspace navigation, just what's shown and
 * who made the page, in the brand's theme (ADR 0029) when it has one. This is the one place a
 * white-label frame would replace; the core always says "Powered by Backcast".
 */
export function SharedFrame({
  brand,
  accent,
  logo,
  children,
}: {
  brand?: string;
  accent?: string | null;
  /** The brand's logo, from the link's own logo route, and the color behind it. */
  logo?: { src: string; background: string | null } | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col print:p-[12mm] print:[box-decoration-break:clone]">
      <BrandTheme accent={accent} />
      {/* No page margin when printing, so the browser has nowhere to print its header and footer:
          they'd carry the page's address, which is the link itself. The frame pads instead, on every
          printed page. */}
      <style>{"@media print { @page { margin: 0; } }"}</style>
      <header className="border-b border-border print:hidden">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <span className="flex min-w-0 items-center gap-2.5">
            {logo ? (
              <BrandLogoImage src={logo.src} background={logo.background} height={32} />
            ) : null}
            <span className="min-w-0 truncate text-sm font-semibold">{brand ?? "Backcast"}</span>
          </span>
          <Badge>Read-only</Badge>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-4 py-4 text-xs text-muted sm:px-6">
          Powered by
          <a
            href="https://backcasthq.com"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-sm text-text-2 underline-offset-2 hover:underline"
          >
            <Logo markSize={14} className="gap-1 text-[13px]" />
          </a>
        </div>
      </footer>
    </div>
  );
}
