"use client";

import { useToast } from "@backcast/ui";
import { useEffect, type RefObject } from "react";

/**
 * After a form's server action succeeds: say so in a toast, and close the disclosure the form
 * sits in, if any, putting focus back on its summary. A confirmation never stays inside a form
 * that stays open.
 *
 * `done` is the action's message for a success; nothing happens while there's an error.
 */
export function useDone(
  state: { done?: string | undefined; error?: string | undefined },
  form: RefObject<HTMLFormElement | null>,
): void {
  const toast = useToast();
  useEffect(() => {
    if (!state.done || state.error) return;
    toast(state.done);
    const details = form.current?.closest("details");
    if (details?.open) {
      details.open = false;
      details.querySelector("summary")?.focus();
    }
    // Each new answer from the action, once; never a new toast function or ref.
  }, [state]);
}
