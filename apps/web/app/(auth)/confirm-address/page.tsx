import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { safeNext } from "../../../lib/auth-messages.ts";
import { OpenedConfirmation } from "./confirm-form.tsx";

export const metadata: Metadata = {
  title: "Confirm your email address",
  robots: { index: false },
};

/**
 * Where the link that confirms a new account's address opens (BACKCAST_EMAIL_VERIFICATION, ADR 0065).
 * Opening it confirms nothing: anyone can make an account with somebody else's address.
 */
export default async function ConfirmAddressPage({ searchParams }: PageProps<"/confirm-address">) {
  const { next } = await searchParams;
  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
        Confirm your email address
      </h1>
      <OpenedConfirmation next={safeNext(next)} />
    </Card>
  );
}
