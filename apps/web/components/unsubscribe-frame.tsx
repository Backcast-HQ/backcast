import { Logo } from "@backcast/ui";
import type { ReactNode } from "react";
import { askFrame } from "../lib/frame.ts";
import { currentCustomHost } from "../lib/workspace-session.ts";

/**
 * The frame around an unsubscribe link's page: the mark, a heading and what to do. No way into the app.
 * On a custom domain (ADR 0063), whose name the host's frame gives stands in for Backcast's.
 */
export async function UnsubscribeFrame({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const at = await currentCustomHost();
  const name = at && (await askFrame({ id: at.workspaceId, slug: at.slug }))?.name;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-4 py-10 sm:py-20">
      {name ? (
        <span className="font-display text-lg font-bold">{name}</span>
      ) : (
        <Logo markSize={24} />
      )}
      <h1 className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] break-words">
        {title}
      </h1>
      {children}
    </main>
  );
}
