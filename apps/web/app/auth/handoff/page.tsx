import { clipName } from "@backcast/core/email";
import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getSystemDb } from "../../../lib/db.ts";
import { askFrame } from "../../../lib/frame.ts";
import { handoffCookieName, isOnward } from "../../../lib/handoff-paths.ts";
import { servesOne } from "../../../lib/places.ts";
import { currentUser } from "../../../lib/session.ts";
import { currentPlace } from "../../../lib/workspace-session.ts";
import { HandoffForm } from "./handoff-form.tsx";
import { SwitchForm } from "./switch-form.tsx";

export const metadata: Metadata = {
  title: { absolute: "Signing in" },
  // Not no-referrer: the form's post must carry this page's Origin.
  referrer: "same-origin",
  robots: { index: false, follow: false },
};

/**
 * Where someone comes back to signed in, with a one-use token in the fragment: on a custom domain (ADR
 * 0063), or from an identity provider (ADR 0064). Loading it spends nothing: the form does, and only
 * from the browser that asked. When the provider's answer would sign out someone else, it says so and
 * waits for a yes.
 */
export default async function HandoffPage({ searchParams }: PageProps<"/auth/handoff">) {
  const at = await currentPlace();
  if (!at) notFound();
  const { failed, on, switch: asked } = await searchParams;
  const user = typeof asked === "string" && !servesOne(at) ? await currentUser() : null;
  const state = (await cookies()).get(handoffCookieName())?.value ?? "";
  const waiting =
    user && typeof asked === "string" ? await getSystemDb().sso.waiting(asked, state) : null;
  const over = failed !== undefined || (asked !== undefined && !waiting);
  const name = servesOne(at) ? (await askFrame({ id: at.workspaceId, slug: at.slug }))?.name : null;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-10">
      {name ? <p className="text-center font-display text-lg font-bold">{name}</p> : null}
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        {user && waiting ? (
          <SwitchForm
            from={user.email}
            to={waiting.email}
            workspace={clipName(waiting.workspaceName) || "a workspace"}
          />
        ) : !over ? (
          <HandoffForm {...(isOnward(on) ? { on } : {})} />
        ) : (
          <>
            <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">
              That sign-in didn&rsquo;t finish
            </h1>
            <Alert tone="warning" role="alert">
              It took too long, or it was started in another browser. Sign in again from here.
            </Alert>
            <Button asChild>
              {/* A plain link: /sign-in here leads to the shared host, which Link can't go to. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/sign-in">Sign in again</a>
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}
