"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * What happened, in place of the form that asked. Focus moves to its heading, so a screen reader
 * hears it and the keyboard starts from here.
 */
export function MessagePanel({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section
      role="status"
      aria-labelledby={id}
      className="flex flex-col gap-2 rounded-[10px] border border-border bg-sunken px-4 py-4 text-sm"
      data-testid={id}
    >
      <h2
        id={id}
        ref={heading}
        tabIndex={-1}
        className="font-display text-lg font-bold outline-none"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}
