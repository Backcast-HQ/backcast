import { Badge, cn, Logo } from "@backcast/ui";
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
  print = false,
  children,
}: {
  brand?: string;
  accent?: string | null;
  /** The brand's logo, from the link's own logo route, and the color behind it. */
  logo?: { src: string; background: string | null } | null;
  /**
   * Laid out for a renderer to print (ADR 0059): the logo on the page rather than in a bar that
   * paper leaves out, at the width of the paper inside its margins, so charts draw at the size
   * they print.
   */
  print?: boolean;
  children: ReactNode;
}) {
  // Paper: 210 mm across less 12 mm each side, as the frame pads each sheet.
  const width = print ? "max-w-[calc(186mm+2rem)] px-4 print:max-w-none print:px-0" : "max-w-5xl";
  return (
    <div className="flex min-h-dvh flex-col print:p-[12mm] print:[box-decoration-break:clone]">
      <BrandTheme accent={accent} />
      {/* No page margin when printing, so the browser has nowhere to print its header and footer:
          they'd carry the page's address, which is the link itself. The frame pads instead, on every
          printed page. */}
      <style>{"@media print { @page { margin: 0; } }"}</style>
      {print ? null : (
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
      )}
      <main
        className={cn(
          "mx-auto flex w-full flex-1 flex-col gap-5",
          width,
          // A closed "Show as a table" is a button, and paper has none.
          print ? "py-6 print:pt-0 [&_summary]:hidden" : "px-4 py-6 sm:px-6 sm:py-8",
        )}
      >
        {print && logo ? (
          <BrandLogoImage src={logo.src} background={logo.background} height={40} />
        ) : null}
        {children}
      </main>
      <footer className="border-t border-border">
        <div
          className={cn(
            "mx-auto flex w-full items-center gap-2 py-4 text-xs text-muted",
            width,
            print ? null : "px-4 sm:px-6",
          )}
        >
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
