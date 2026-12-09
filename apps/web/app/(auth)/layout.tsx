import { Logo } from "@backcast/ui";
import type { ReactNode } from "react";

/** Signed-out pages: the logo over one narrow card, on the kit's field contour pattern. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center px-4 pt-14 pb-10 sm:justify-center sm:pt-10">
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64 w-full"
        viewBox="0 0 200 120"
        preserveAspectRatio="none"
        fill="none"
        stroke="var(--border)"
        strokeWidth="1"
      >
        <path d="M-10 30 C40 10 80 50 130 30 S200 10 220 30" vectorEffect="non-scaling-stroke" />
        <path d="M-10 50 C40 30 80 70 130 50 S200 30 220 50" vectorEffect="non-scaling-stroke" />
        <path d="M-10 70 C40 50 80 90 130 70 S200 50 220 70" vectorEffect="non-scaling-stroke" />
        <path d="M-10 90 C40 70 80 110 130 90 S200 70 220 90" vectorEffect="non-scaling-stroke" />
      </svg>
      <main className="relative flex w-full max-w-sm flex-col gap-6">
        <Logo markSize={36} className="gap-3 self-center text-[32px]" />
        {children}
      </main>
    </div>
  );
}
