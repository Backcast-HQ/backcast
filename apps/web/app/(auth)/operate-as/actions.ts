"use server";

import { redirect } from "next/navigation";
import { endCurrentOperateAs } from "../../../lib/operate-as.ts";

/**
 * End session, from the banner (ADR 0030): ends the session this browser's cookie names and clears
 * the cookie. It takes no arguments, so it can't end anyone else's, and Next refuses a server
 * action posted from another origin.
 */
export async function endOperateAsAction(): Promise<void> {
  await endCurrentOperateAs();
  redirect("/operate-as/ended");
}
