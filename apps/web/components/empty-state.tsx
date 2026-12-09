import type { ReactNode } from "react";

/** An empty panel (kit: "No target yet"): contour rings, a heading, a line of help, an action. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border-strong bg-surface px-5 py-10 text-center">
      <svg width="72" height="56" viewBox="0 0 72 56" aria-hidden="true" fill="none">
        <path
          d="M36 4 C56 3 68 15 67 29 C66 44 53 53 35 52 C18 51 5 42 6 27 C7 13 19 5 36 4 Z"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
        />
        <path
          d="M37 15 C48 14 55 21 54 29 C53 38 46 42 36 42 C26 41 19 36 20 28 C21 20 28 15 37 15 Z"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
        />
      </svg>
      <h2 className="font-display text-lg font-bold">{title}</h2>
      <div className="max-w-[300px] text-[13px] text-muted">{children}</div>
      {action}
    </div>
  );
}
