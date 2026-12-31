import { Alert } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { feedbackUrl, offersFeedback } from "../../../../../lib/feedback.ts";
import { requireWorkspace } from "../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Send feedback" };

/** On to the host's own feedback page, from the menu's link (components/feedback-link.tsx). */
export default async function SendFeedbackPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/send-feedback">) {
  const [{ slug }, { from }] = await Promise.all([params, searchParams]);
  const ctx = await requireWorkspace(slug);
  if (!(await offersFeedback(ctx))) notFound();
  const url = await feedbackUrl(ctx, from);
  if (url) redirect(url);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Send feedback</h1>
      <Alert tone="danger" role="alert">
        Feedback can&apos;t be sent right now. Reload this page in a minute to try again.
      </Alert>
    </div>
  );
}
