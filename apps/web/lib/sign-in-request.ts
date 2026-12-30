// What every action behind the signed-out forms starts with: which host it's on, whose address it came
// from, and how a limit is said.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientAddress, trustedProxyHops } from "./client-address.ts";
import { currentOperateAs } from "./operate-as.ts";
import { currentCustomHost, leaveCustomHost } from "./workspace-session.ts";

/** Leaves for the shared host when this is a custom domain: its forms take passwords, not this one. */
export async function refuseOnCustomHost(): Promise<void> {
  const at = await currentCustomHost();
  if (at) redirect(leaveCustomHost(at, "/"));
}

/**
 * For everything that changes how someone signs in (ADR 0065): only on the shared host, and never in a
 * session as a member (ADR 0030), which is staff looking on and not the person.
 */
export async function refuseElsewhere(): Promise<void> {
  await refuseOnCustomHost();
  if (await currentOperateAs()) redirect("/");
}

/** The browser's address, or null when no trusted proxy gives one. */
export async function requestClient(): Promise<string | null> {
  return clientAddress((await headers()).get("x-forwarded-for"), trustedProxyHops());
}

/** What to say to someone who has to wait `seconds`, or null for none. */
export function tooMany(seconds: number): string | null {
  if (seconds === 0) return null;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
