import type { ComponentProps } from "react";
import { cn } from "./cn.ts";

/** A surface panel: white (or dark surface), 1 px border, 12 px radius. */
export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-lg border border-border bg-surface p-4 sm:p-5", className)}
      {...props}
    />
  );
}

/** A card heading: Schibsted 700, 18 px. */
export function CardTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("font-display text-lg font-bold", className)} {...props} />;
}
