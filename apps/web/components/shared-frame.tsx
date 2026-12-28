import { Badge, cn } from "@backcast/ui";
import type { ReactNode } from "react";
import type { PageFrame } from "../lib/frame.ts";
import { BrandLogoImage } from "./brand-logo.tsx";
import { BrandTheme } from "./brand-theme.tsx";
import { FrameMark, PoweredBy } from "./frame.tsx";

/**
 * The frame around a share link's page (ADR 0020): no workspace navigation, just what's shown and
 * who made the page, in the brand's theme (ADR 0029) when it has one. A host may put its own name,
 * logo and footer on it (ADR 0063: `frame`); without one the core says "Powered by Backcast".
 */
export function SharedFrame({
  brand,
  accent,
  logo,
  frame,
  print = false,
  children,
}: {
  brand?: string;
  accent?: string | null;
  /** The brand's logo, from the link's own logo route, and the color behind it. */
  logo?: { src: string; background: string | null } | null;
  /** The host's frame, and the link's own route to its logo. */
  frame?: (PageFrame & { src: string }) | null;
  /**
   * Laid out for a renderer to print (ADR 0059): the logo on the page rather than in a bar that
   * paper leaves out, at the width of the paper inside its margins, so charts draw at the size
   * they print.
   */
  print?: boolean;
  children: ReactNode;
}) {
  const mark =
    frame && (frame.logo || frame.name) ? <FrameMark frame={frame} src={frame.src} /> : null;
  const footer = frame?.footer ?? null;
  const poweredBy = frame?.poweredBy ?? true;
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
              {mark ? (
                <span className="min-w-0 max-w-[50%] shrink-0" data-frame-mark="">
                  {mark}
                </span>
              ) : null}
              {mark && brand ? <span aria-hidden className="h-5 w-px shrink-0 bg-border" /> : null}
              {logo ? (
                <BrandLogoImage src={logo.src} background={logo.background} height={32} />
              ) : null}
              {brand || !mark ? (
                <span className="min-w-0 truncate text-sm font-semibold">
                  {brand ?? "Backcast"}
                </span>
              ) : null}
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
        {print && (mark || logo) ? (
          <div className="flex items-center gap-4">
            {mark ? (
              <span className="min-w-0 max-w-[50%]" data-frame-mark="">
                {mark}
              </span>
            ) : null}
            {logo ? (
              <BrandLogoImage src={logo.src} background={logo.background} height={40} />
            ) : null}
          </div>
        ) : null}
        {children}
      </main>
      {footer || poweredBy ? (
        <footer className="border-t border-border">
          <div
            className={cn(
              "mx-auto flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4 text-xs text-muted",
              width,
              print ? null : "px-4 sm:px-6",
            )}
          >
            {footer ? <span className="min-w-0 break-words">{footer}</span> : null}
            {poweredBy ? <PoweredBy /> : null}
          </div>
        </footer>
      ) : null}
    </div>
  );
}
