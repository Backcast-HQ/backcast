import { Logo } from "@backcast/ui";
import type { ReactNode } from "react";

/** The frame around an unsubscribe link's page: the mark, a heading and what to do. No way into the app. */
export function UnsubscribeFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-4 py-10 sm:py-20">
      <Logo markSize={24} />
      <h1 className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] break-words">
        {title}
      </h1>
      {children}
    </main>
  );
}
