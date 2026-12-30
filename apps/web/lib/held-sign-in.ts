// The Google or Microsoft sign-in this browser has waiting (ADR 0065), found by a cookie only it holds.
// The one place the web app reads that cookie.
import "server-only";
import { heldCookieName, type HeldView } from "@backcast/auth";
import { createLogger } from "@backcast/core";
import { HELD_SIGN_IN_SECONDS } from "@backcast/db";
import { cookies } from "next/headers";
import { heldSignIns } from "./auth.ts";
import { appBaseUrl } from "@backcast/core/email";
import { emailSettings, heldLinkEmail } from "./email-settings.ts";
import { HELD_LINK_PATH } from "./held-sign-in-paths.ts";
import { later } from "./later.ts";
import { mailLimits } from "./mail-limits.ts";
import { secureCookie } from "./operate-as-cookie.ts";
import type { MailRequest } from "./password-reset.ts";

const cookieName = () => heldCookieName(secureCookie());

/** The browser's token, or "" when it has none. */
export async function heldToken(): Promise<string> {
  return (await cookies()).get(cookieName())?.value ?? "";
}

/** What the page may show, or null when nothing's waiting. */
export async function heldView(): Promise<HeldView | null> {
  return heldSignIns().view(await heldToken());
}

/** Drops the browser's cookie, once it's no use. */
export async function forgetHeld(): Promise<void> {
  const name = cookieName();
  (await cookies()).delete({ name, path: "/", secure: name.startsWith("__Host-") });
}

const MINUTES = HELD_SIGN_IN_SECONDS / 60;
const limits = mailLimits("held", { minutes: MINUTES });
const log = createLogger({ fields: { service: "web", task: "held-sign-in" } });
const failed = (error: unknown) =>
  // The error's class only: the SMTP URL carries a password, and the link is a credential.
  log.warn("sign-in link email failed", {
    error: error instanceof Error ? error.name : "unknown",
  });

/**
 * Mails a link that proves whose the waiting sign-in's address is. Answers before anyone looks the
 * address up, and the same whether or not there's anybody to mail.
 */
export async function mailHeldLink(client: string | null): Promise<MailRequest | null> {
  if (!emailSettings(process.env)) return { answer: "no_email" };
  const token = await heldToken();
  const view = await heldSignIns().view(token);
  if (!view || view.proven) return null;
  try {
    const seconds = await limits.ask(view.email, client);
    if (seconds > 0) return { answer: "limited", seconds };
  } catch (error) {
    failed(error);
    return { answer: "unavailable" };
  }
  later(() => sendLink(token, view), failed);
  return { answer: "asked" };
}

async function sendLink(token: string, { email, provider }: HeldView): Promise<void> {
  if (!(await limits.mayMail(email))) {
    log.warn("sign-in link skipped: the address has had enough for now");
    return;
  }
  const made = await heldSignIns().link(token);
  if (!made) return;
  if (!(await limits.mailed(email))) {
    log.warn("sign-in link skipped: hourly limit for the install");
    return;
  }
  const { sendEmail } = await import("./email.ts");
  const link = `${appBaseUrl(process.env) ?? ""}${HELD_LINK_PATH}#${made.link}`;
  await sendEmail(heldLinkEmail({ to: made.email, link, minutes: MINUTES, provider }));
}
