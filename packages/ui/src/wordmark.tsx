import type { ComponentProps } from "react";
import { cn } from "./cn.ts";

/** The logo is the name for now (kit: Logo): Schibsted Grotesk 700, -0.04em, in Spruce. */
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
