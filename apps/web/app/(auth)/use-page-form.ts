"use client";

import { focusProblem } from "@backcast/ui";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  type RefObject,
  type SubmitEvent,
} from "react";
import type { ActionResult } from "../../lib/action-result.ts";

/**
 * A form on a signed-out page, whose answer the page itself shows: there are no toasts out here
 * (docs/ui.md, "Telling people what happened"). Spread `form` on the `<form>`. A refusal keeps what was
 * typed and ticked, but for the password. Without JavaScript, or before it has loaded, the form posts
 * as any form does and the page comes back with `state`.
 */
export function usePageForm<S extends ActionResult>(
  action: (prev: S, form: FormData) => Promise<S>,
): {
  state: S;
  pending: boolean;
  form: {
    ref: RefObject<HTMLFormElement | null>;
    action: (form: FormData) => void;
    onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  };
} {
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState<S, FormData>(
    action as (prev: Awaited<S>, form: FormData) => Promise<S>,
    {} as Awaited<S>,
  );
  useEffect(() => {
    if (!state.error) return;
    const boxes = ref.current?.querySelectorAll<HTMLInputElement>('input[type="password"]') ?? [];
    for (const box of boxes) box.value = "";
    // The button does this for an answer that comes while the page is open. One posted before the
    // script had loaded comes back as a new page, where nothing has focus yet.
    if (ref.current) focusProblem(ref.current);
  }, [state]);
  return {
    state,
    pending,
    form: {
      ref,
      action: dispatch,
      // React empties a form once its `action` has run, refused or not.
      onSubmit: (event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        const data = new FormData(event.currentTarget, event.nativeEvent.submitter);
        startTransition(() => dispatch(data));
      },
    },
  };
}
