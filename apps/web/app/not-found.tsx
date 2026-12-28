import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import { MessagePage } from "../components/message-page.tsx";
import { NotFoundTitle } from "../components/not-found-title.tsx";
import { sharedUrl } from "../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Any address that isn't a page, and a workspace the person isn't in. One page for both, so it
 * never says which: whether a workspace exists is its members' business.
 *
 * It's rendered for each request, since the root layout reads the request's nonce, so the link follows
 * the address the server was started with, which a built image doesn't know.
 */
export default function NotFound() {
  return (
    <MessagePage
      title="Page not found"
      actions={
        <Button asChild>
          <a href={sharedUrl("/?all")}>Go to your workspaces</a>
        </Button>
      }
    >
      There&apos;s nothing at this address, or it isn&apos;t something you can open.
      <NotFoundTitle />
    </MessagePage>
  );
}
