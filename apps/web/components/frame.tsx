import { Logo } from "@backcast/ui";
import type { PageFrame } from "../lib/frame.ts";

/**
 * Whose page it is, in a host's frame (ADR 0063): its logo, or its name without one. The logo comes
 * from the page's own logo route (`src`), never the host's address. Null when the frame has neither.
 */
export function FrameMark({
  frame,
  src,
  height = 28,
}: {
  frame: Pick<PageFrame, "name" | "logo">;
  src: string;
  height?: number;
}) {
  if (frame.logo) {
    return (
      // A plain img: the bytes are served as they were checked, with nothing to optimize.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={frame.name ?? "Logo"}
        // On white in dark mode, as a brand's logo is: most are drawn for a light page.
        className="block w-auto max-w-full rounded-sm object-contain object-left dark:bg-white dark:p-1"
        style={{ height }}
      />
    );
  }
  if (!frame.name) return null;
  return (
    <span className="block truncate font-display text-[17px] font-bold tracking-[-0.01em]">
      {frame.name}
    </span>
  );
}

/** "Powered by Backcast", as the core's own frame says. */
export function PoweredBy() {
  return (
    <span className="inline-flex items-center gap-2">
      Powered by
      <a
        href="https://backcasthq.com"
        rel="noopener noreferrer"
        className="inline-flex items-center rounded-sm text-text-2 underline-offset-2 hover:underline"
      >
        <Logo markSize={14} className="gap-1 text-[13px]" />
      </a>
    </span>
  );
}
