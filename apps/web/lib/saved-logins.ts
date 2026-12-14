// How a saved login is told apart from others of its platform. A login is labeled by the account
// it reaches when there's one, else "<Platform> login", so two can carry the same label. Pure, so
// it's tested without a database.
import type { SavedLogin } from "@backcast/db";
import { formatInstant } from "./connections.ts";

const serves = (n: number) => (n === 1 ? "1 connection" : `${n} connections`);

/**
 * When the login was saved (added, or signed in again), to the minute in the brand's zone, and how
 * many connections it serves. Never anything from its credentials. One needing a sign-in says so
 * instead of when.
 */
export function savedLoginDetail(
  login: Pick<SavedLogin, "status" | "updatedAt" | "connections">,
  timeZone: string,
  locale: string | undefined,
): string {
  if (login.status !== "ok") return `Sign in again below · ${serves(login.connections)}`;
  return `${formatInstant(login.updatedAt, timeZone, locale)} · ${serves(login.connections)}`;
}
