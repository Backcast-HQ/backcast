// Signing in and out, in the audit log of each workspace the account is in (ADR 0061). Written after
// the response, so it never slows or stops a sign-in, and a failed one takes the same time whether
// its address has an account or not.
import { recordSignIn, type SignInAction } from "@backcast/db";
import { after } from "next/server";
import { auditLog } from "./audit.ts";
import { clientAddress, trustedProxyHops } from "./client-address.ts";
import { getDb, getSystemDb } from "./db.ts";

const failed = (error: unknown): void =>
  // The error's class only: a failed query's message carries the address.
  console.error("A sign-in wasn't logged:", error instanceof Error ? error.name : "unknown");

/** Runs once the response is sent, or at once outside a request. */
function later(task: () => Promise<void>): void {
  const run = () => task().catch(failed);
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Who it was: an account, or for a failed sign-in the address that was tried. */
export type SignInWho = { userId: string } | { email: string };

/**
 * Notes a sign-in, a sign-out or a failed sign-in, with where the request came from. Returns at
 * once. An address with no account is recorded nowhere, not even as a miss.
 */
export function noteSignIn(action: SignInAction, who: SignInWho, headers: Headers | null): void {
  const gate = auditLog();
  if (!gate.enabled) return;
  const client = {
    ip: clientAddress(headers?.get("x-forwarded-for") ?? null, trustedProxyHops()),
    userAgent: headers?.get("user-agent") ?? null,
  };
  later(async () => {
    const userId = "userId" in who ? who.userId : await getSystemDb().userIdByEmail(who.email);
    if (!userId) return;
    await recordSignIn({ tenant: getDb().tenant, gate, onError: failed }, action, userId, client);
  });
}
