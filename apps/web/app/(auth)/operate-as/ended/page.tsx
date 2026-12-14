import { Card } from "@backcast/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Session ended", robots: { index: false } };

/** After End session, or signing out of a session as a member (ADR 0030). */
export default function OperateAsEndedPage() {
  return (
    <Card className="flex flex-col gap-3 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Session ended</h1>
      <p className="text-sm text-text-2">
        You&rsquo;re no longer viewing as the member. You can close this tab.
      </p>
    </Card>
  );
}
