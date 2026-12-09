import type { ComponentProps } from "react";
import { cn } from "./cn.ts";

// The Confluence mark (kit: Logo): five fine lines bend into one short, heavier line, many sources
// becoming one number. Below 28 px it drops to three lines so it stays crisp, as the favicon does.
// Tile and lines keep the brand colours in both themes, as on backcasthq.com.
const DETAIL =
  "M7 6.5C14 6.5 14.5 16 20 16M7 11.25C13 11.25 15 16 20 16M7 16H20M7 20.75C13 20.75 15 16 20 16M7 25.5C14 25.5 14.5 16 20 16";
const SIMPLE = "M7 7.5C13.5 7.5 14.5 16 20 16M7 16H20M7 24.5C13.5 24.5 14.5 16 20 16";
const TILE = "#1F4A3F";
const LINES = "#E8EEEA";

export interface MarkProps extends Omit<ComponentProps<"svg">, "children"> {
  /** Width and height in px. */
  size?: number;
}

/** The mark on its own. Decorative: pair it with the name or give its link a label. */
export function Mark({ size = 28, className, ...props }: MarkProps) {
  const small = size < 28;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("shrink-0", className)}
      {...props}
    >
      <rect width="32" height="32" rx="7" fill={TILE} />
      <path
        d={small ? SIMPLE : DETAIL}
        fill="none"
        stroke={LINES}
        strokeWidth={small ? 2.4 : 1.4}
        strokeLinecap="round"
      />
      <path
        d="M19 16H25"
        fill="none"
        stroke={LINES}
        strokeWidth={small ? 3.6 : 3.2}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The name (kit: Logo): Schibsted Grotesk 700, -0.04em, in Spruce. */
export function Wordmark({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn("font-display text-[25px] font-bold tracking-[-0.04em] text-brand", className)}
      {...props}
    >
      Backcast
    </span>
  );
}

export interface LogoProps extends ComponentProps<"span"> {
  /** The mark's size in px; the name follows the text size set by className. */
  markSize?: number;
}

/** The lockup: the mark beside the name, as in the site's nav. */
export function Logo({ markSize = 28, className, ...props }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[25px]", className)} {...props}>
      <Mark size={markSize} />
      <Wordmark className="text-[length:inherit]" />
    </span>
  );
}
