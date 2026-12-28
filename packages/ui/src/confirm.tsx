"use client";

import { useId, type ReactNode, type Ref } from "react";
import { cn } from "./cn.ts";

/**
 * A question asked in place of the button that raised it ("Delete this note?"), with its answers
 * as `children`. Give its `ref` the `panel` of `useSwapFocus`, and the button's the `opener`: the
 * question takes focus, so it's read before its answers and a key held down on Delete doesn't
 * answer it, and the button gets focus back when it's turned down.
 */
export function Confirm({
  question,
  className,
  children,
  ref,
}: {
  question: string;
  className?: string;
  children: ReactNode;
  ref: Ref<HTMLElement>;
}) {
  const id = useId();
  return (
    <span
      ref={ref}
      role="group"
      aria-labelledby={id}
      tabIndex={-1}
      className={cn("flex flex-wrap items-center gap-2 rounded-sm text-sm", className)}
    >
      <span id={id}>{question}</span>
      {children}
    </span>
  );
}
