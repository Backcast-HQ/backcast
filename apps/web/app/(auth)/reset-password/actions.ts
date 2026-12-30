"use server";

import type { ResetView } from "@backcast/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionResult } from "../../../lib/action-result.ts";
import { passwordResets } from "../../../lib/auth.ts";
import { PASSWORD_PROBLEMS } from "../../../lib/auth-messages.ts";
import { refuseElsewhere } from "../../../lib/sign-in-request.ts";
import { sharedUrl } from "../../../lib/workspace-hosts.ts";

export interface ResetState extends ActionResult {
  /** The link stopped working while the page was open. */
  expired?: true;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** What a link is for, or null when it isn't good any more. Uses nothing up. */
export async function openReset(token: string): Promise<ResetView | null> {
  await refuseElsewhere();
  return passwordResets().view(text(token));
}

/** Sets the new password, then on to sign in with it: a link never signs anyone in by itself. */
export async function resetPassword(_prev: ResetState, form: FormData): Promise<ResetState> {
  await refuseElsewhere();
  const keep = new Set(form.getAll("keep").map(text));
  const done = await passwordResets().reset(
    text(form.get("token")),
    text(form.get("password")),
    keep,
    await headers(),
  );
  if (done.ok) redirect(sharedUrl("/sign-in?reset=1"));
  if (done.reason === "expired") return { expired: true };
  return { error: PASSWORD_PROBLEMS[done.reason], field: "password" };
}
