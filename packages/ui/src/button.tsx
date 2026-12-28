import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./cn.ts";
import { PendingButton } from "./pending-button.tsx";

// Contour buttons: primary, secondary, ghost and danger; control heights 32, 40 and 48.
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md font-semibold transition-colors motion-reduce:transition-none disabled:pointer-events-none aria-disabled:cursor-default [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-action text-action-text hover:bg-action-hover disabled:bg-sunken disabled:text-disabled aria-disabled:bg-sunken aria-disabled:text-disabled",
        secondary:
          "border border-border-strong bg-surface font-medium text-text hover:border-secondary-hover-border hover:bg-secondary-hover disabled:border-sunken disabled:text-disabled aria-disabled:border-sunken aria-disabled:bg-surface aria-disabled:text-disabled",
        ghost:
          "bg-transparent text-action hover:bg-ghost-hover disabled:text-disabled aria-disabled:bg-transparent aria-disabled:text-disabled",
        danger:
          "bg-danger text-action-text hover:bg-danger-hover disabled:bg-danger-bg disabled:text-disabled aria-disabled:bg-danger-bg aria-disabled:text-disabled",
      },
      size: {
        sm: "h-8 rounded-sm px-3 text-[13px]",
        md: "h-10 px-4 text-sm",
        lg: "h-12 px-[22px] text-base",
        icon: "size-10 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  /** Render the child (a link, say) with the button's styles instead of a <button>. */
  asChild?: boolean;
  /**
   * Its press is on its way: it looks turned off and refuses another press, but keeps keyboard
   * focus, which `disabled` would drop (see `PendingButton`). Use it for every wait on an answer.
   */
  pending?: boolean | undefined;
}

/** A plain button unless `type="submit"` is asked for, so one in a form never submits by surprise. */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  pending,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot className={classes} {...props} />;
  return <PendingButton pending={pending} className={classes} {...props} />;
}
