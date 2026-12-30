import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { connection } from "next/server";
import { FollowLink } from "./follow-link.tsx";

export const metadata: Metadata = { title: "Is it you?", robots: { index: false } };

/** Where the link mailed to prove an address opens (ADR 0065). Opening it changes nothing. */
export default async function HeldLinkPage() {
  // Made for each visit, so proxy.ts's headers hold: never kept, and no address given on.
  await connection();
  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Is it you signing in?</h1>
      <FollowLink />
    </Card>
  );
}
