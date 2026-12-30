import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { connection } from "next/server";
import { OpenedReset } from "./reset-form.tsx";

export const metadata: Metadata = { title: "Set a new password", robots: { index: false } };

/** Where an emailed link, or one the server's operator made, sets a new password (ADR 0065). */
export default async function ResetPasswordPage() {
  // Made for each visit, so proxy.ts's headers hold: never kept, and no address given on.
  await connection();
  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Set a new password</h1>
      <OpenedReset />
    </Card>
  );
}
