import { Logo } from "@backcast/ui";
import type { ReactNode } from "react";

/** A page that's one message: a heading, a plain sentence, and what to do next. */
export function Message({
  title,
  children,
  actions,
  alert = false,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  /** Read out as soon as it shows: it took the place of the page someone was on. */
  alert?: boolean;
}) {
  return (
    <div role={alert ? "alert" : undefined} className="flex flex-col items-start gap-4">
      <h1 className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] sm:text-[32px]">
        {title}
      </h1>
      <p className="max-w-[65ch] text-sm text-text-2">{children}</p>
      <div className="flex flex-wrap items-center gap-2.5">{actions}</div>
    </div>
  );
}

/** A `Message` with no menu round it, for a page outside a workspace: the logo over it. */
export function MessagePage(props: Parameters<typeof Message>[0]) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 pt-14 pb-10 sm:justify-center sm:pt-10">
      <main id="main" className="flex w-full max-w-md flex-col gap-8">
        <Logo markSize={32} className="gap-3 text-[28px]" />
        <Message {...props} />
      </main>
    </div>
  );
}
