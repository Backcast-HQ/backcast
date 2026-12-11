import type { ComponentProps } from "react";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/**
 * A native select (kit: Inputs), so phones keep their own picker and forms post it as ever, drawn
 * like `Input`: 40 px, strong border, spruce focus ring, red border when `aria-invalid`, sunken and
 * muted when disabled. The browser's arrow is turned off and the kit's chevron drawn in its place,
 * 12 px from the right edge, with room left for it so a long option never runs under it.
 *
 * `className` sizes the box (width, `sm:w-44`, `flex-1`); `selectClassName` is for the control
 * itself. Every other prop goes to the `<select>`.
 */
export function Select({
  className,
  selectClassName,
  children,
  ...props
}: ComponentProps<"select"> & { selectClassName?: string }) {
  return (
    <span className={cn("relative block min-w-0", className)}>
      <select
        className={cn(
          "peer h-10 w-full min-w-0 appearance-none truncate rounded-md border border-border-strong bg-surface pr-9 pl-3 text-sm text-text",
          "focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none",
          "aria-invalid:border-danger",
          "disabled:cursor-not-allowed disabled:border-border disabled:bg-sunken disabled:text-muted",
          selectClassName,
        )}
        {...props}
      >
        {children}
      </select>
      <Icon
        name="chevronDown"
        size={16}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted peer-disabled:opacity-60"
      />
    </span>
  );
}
