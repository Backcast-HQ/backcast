"use client";

import { Icon } from "@backcast/ui";
import { usePathname } from "next/navigation";
import { FEEDBACK_ISSUES, pageInWorkspace } from "../lib/feedback-page.ts";

/**
 * The menu's "Send feedback". `ask` is this workspace's page that asks the host where to go
 * (send-feedback), given the path of this one; without it, a public issue. In a new tab, so what
 * someone was doing stays as it was.
 */
export function FeedbackLink({ slug, ask }: { slug: string; ask: string | null }) {
  const from = pageInWorkspace(usePathname(), slug);
  return (
    <a
      href={ask ? `${ask}?${new URLSearchParams({ from }).toString()}` : FEEDBACK_ISSUES}
      target="_blank"
      rel="noreferrer"
      className="flex h-10 items-center gap-2.5 rounded-sm px-2.5 text-sm text-text-2 hover:bg-ghost-hover"
    >
      <Icon name="mail" />
      <span>
        Send feedback<span className="sr-only"> (opens in a new tab)</span>
      </span>
    </a>
  );
}
