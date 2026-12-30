// "Send feedback" in a workspace's menu: without a host, a link to a public issue.
// With the feedback service, the host is asked for its own page once someone presses it, and told
// where they were.
import "server-only";
import { askWithin, FEEDBACK_TIMEOUT_MS } from "@backcast/plugin-api";
import { isClient } from "./clients.ts";
import { FEEDBACK_ISSUES, feedbackPage } from "./feedback-page.ts";
import { safeHref } from "./host-links.ts";
import { currentOperateAs } from "./operate-as.ts";
import { hostServices } from "./plugins.ts";
import { currentCustomHost } from "./workspace-session.ts";
import type { WorkspaceContext } from "./workspace.ts";

/**
 * Whether this person is offered it: the team, as themselves. A client's feedback is for the team
 * (ADR 0060), staff viewing as a member have nothing of the member's to say (ADR 0030), and a custom
 * domain shows nothing of the host (ADR 0063).
 */
export async function offersFeedback({ workspace }: WorkspaceContext): Promise<boolean> {
  if (isClient(workspace.role)) return false;
  return (await currentOperateAs()) === null && (await currentCustomHost()) === null;
}

/** Whether a host takes it; without one it goes to a public issue, with nothing filled in. */
export const hostTakesFeedback = (): boolean => hostServices().feedback !== undefined;

/** Where to send it from the page at `from`, or null when the host didn't say. */
export async function feedbackUrl(
  { user, workspace }: WorkspaceContext,
  from: unknown,
): Promise<string | null> {
  const service = hostServices().feedback;
  if (!service) return FEEDBACK_ISSUES;
  try {
    const answer = await askWithin("feedback", FEEDBACK_TIMEOUT_MS, () =>
      service(
        { id: workspace.id, slug: workspace.slug },
        { userId: user.id, role: workspace.role },
        { ...feedbackPage(from), appVersion: process.env.BACKCAST_VERSION || "dev" },
      ),
    );
    const href = safeHref(answer.href);
    if (!href) console.error("The host's feedback service gave no link that can be opened.");
    return href;
  } catch (error) {
    console.error("The host's feedback service failed:", error);
    return null;
  }
}
