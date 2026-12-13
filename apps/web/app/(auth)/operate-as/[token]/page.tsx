import { Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { isOperateAsToken } from "@backcast/db";
import { Spent } from "../spent.tsx";

// The token is in the address: never send it on to another site as a referrer.
export const metadata: Metadata = {
  title: "Start session",
  referrer: "same-origin",
  robots: { index: false, follow: false },
};

/**
 * Where a session's link leads (ADR 0030). Opening it changes nothing: a link previewer or mail
 * scanner that fetches it can't spend it. Start session posts to /operate-as/<token>/start, which
 * opens the session once.
 */
export default async function OperateAsLinkPage({ params }: PageProps<"/operate-as/[token]">) {
  const { token } = await params;
  if (!isOperateAsToken(token)) return <Spent />;
  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Start session</h1>
        <p className="text-sm text-text-2">
          You&rsquo;ll see this workspace as the member you asked to help, until the session ends. A
          banner on every page shows whose view it is, with End session.
        </p>
      </div>
      <form method="post" action={`/operate-as/${token}/start`}>
        <Button type="submit" className="w-full">
          Start session
        </Button>
      </form>
    </Card>
  );
}
