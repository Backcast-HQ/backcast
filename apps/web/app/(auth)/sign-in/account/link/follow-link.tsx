"use client";

import { Button } from "@backcast/ui";
import { useLink } from "../../../use-link.ts";
import { usePageForm } from "../../../use-page-form.ts";
import { followLink, type HeldState } from "../actions.ts";
import { StartAgain } from "../held-forms.tsx";
import { CheckingLink } from "../../../reset-password/reset-form.tsx";

/** Nothing to ask the server yet: the button does. */
const here = (token: string) => Promise.resolve(token);

export function FollowLink() {
  const { token, opened } = useLink(here);
  const { state, pending, form } = usePageForm<HeldState>(followLink);
  if (opened === undefined) return <CheckingLink />;
  if (!opened || state.expired) {
    return (
      <StartAgain>
        That link works once, for 15 minutes, and only in the browser where you asked for it.
      </StartAgain>
    );
  }
  return (
    <form {...form} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm">
        You asked for this link to show that the email address is yours. If you didn&apos;t, close
        this page: nothing has happened, and nothing will.
      </p>
      <Button type="submit" size="lg" pending={pending} className="w-full">
        {pending ? "One moment…" : "Yes, go on"}
      </Button>
    </form>
  );
}
