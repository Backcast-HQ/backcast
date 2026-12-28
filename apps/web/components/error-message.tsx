"use client";

import { Button } from "@backcast/ui";
import { useTransition, type ReactNode } from "react";
import { Message, MessagePage } from "./message-page.tsx";

/**
 * What an error page says (app/error.tsx and the ones under it). Never what went wrong: a server's
 * error can name a query, a host or a tenant, so that stays in the server's log.
 */
export function ErrorMessage({
  retry,
  back,
  plain = false,
}: {
  /** Next's: fetches and draws the page again. */
  retry: () => void;
  /** Another way out, beside Try again. */
  back?: ReactNode;
  /** With no menu round it, so on a page of its own. */
  plain?: boolean;
}) {
  const [pending, start] = useTransition();
  const Shown = plain ? MessagePage : Message;
  return (
    <Shown
      alert
      title="Something went wrong"
      actions={
        <>
          <Button pending={pending} onClick={() => start(() => retry())}>
            Try again
          </Button>
          {back}
        </>
      }
    >
      This page didn&apos;t load, so try again in a moment.
    </Shown>
  );
}
