import { Alert, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { askFrame } from "../../../lib/frame.ts";
import { currentCustomHost } from "../../../lib/workspace-session.ts";
import { HandoffForm } from "./handoff-form.tsx";

export const metadata: Metadata = {
  title: { absolute: "Signing in" },
  // Not no-referrer: the form's post must carry this page's Origin.
  referrer: "same-origin",
  robots: { index: false, follow: false },
};

/**
 * Where the shared host sends someone back to on a custom domain (ADR 0063), with a one-use token in
 * the fragment. Loading it spends nothing: the form does, and only from the browser that asked.
 */
export default async function HandoffPage({ searchParams }: PageProps<"/auth/handoff">) {
  const at = await currentCustomHost();
  if (!at) notFound();
  const { failed } = await searchParams;
  const name = (await askFrame({ id: at.workspaceId, slug: at.slug }))?.name;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-10">
      {name ? <p className="text-center font-display text-lg font-bold">{name}</p> : null}
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        {failed === undefined ? (
          <HandoffForm />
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
