"use client";

// The one way a component runs a server action (docs/ui.md, "Telling people what happened"). Both
// hooks tell the person what became of it from the action's own promise, so they're told when the
// answer lands after the form has closed, been replaced by a revalidation or been left behind.
import { focusProblem, useToast } from "@backcast/ui";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useTransition,
  type RefObject,
  type SubmitEvent,
} from "react";
import { requestFormReset } from "react-dom";
import { tellResult, type ActionResult } from "./action-result.ts";

const NEXT = { rethrow: unstable_rethrow, isOutdated: unstable_isUnrecognizedActionError };

export interface FormActionOptions<S extends ActionResult> {
  /** Runs once it was done: closes the form's dialog, say. */
  onDone?: ((result: S) => void) | undefined;
  /**
   * "toast" for a form that is only a button or a switch, with nowhere to put an error. "page" for a
   * component that shows `state.error` itself without putting `form` on a `<form>`. Left out, the
   * form shows it. Either way it's a toast once there's nothing left to show it.
   */
  errors?: "toast" | "page" | undefined;
  /**
   * Doing it twice comes to the same as doing it once, so **Try again** can be offered. Never for
   * adding, sending or anything that may have half happened.
   */
  repeatable?: boolean | undefined;
  /** What to say when it was done and the action goes on to another page. */
  moved?: string | undefined;
}

export interface FormAction<S> {
  /** The action's last answer: an error to show, what was typed, or a result that stays. */
  state: S;
  pending: boolean;
  /** Spread on the `<form>`. */
  form: {
    ref: RefObject<HTMLFormElement | null>;
    action: (form: FormData) => void;
    onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  };
  /** Sends the form's values by hand, for a form with checks of its own before it's sent. */
  send: (form: FormData) => void;
}

/** Whether the component is still on the page. */
function useMounted(): RefObject<boolean> {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/** Whether something is on the page and open: not in a closed `<details>` or `<dialog>`. */
const showing = (el: HTMLElement | null) =>
  el !== null && el.isConnected && el.getClientRects().length > 0;

/** Empties a form's password boxes, as a browser does on any refused sign-in. */
function clearSecrets(form: HTMLFormElement | null): void {
  const boxes = form?.querySelectorAll<HTMLInputElement>('input[type="password"]') ?? [];
  for (const box of boxes) box.value = "";
}

/**
 * A form that runs a server action:
 *
 * ```tsx
 * const { state, pending, form } = useFormAction(saveThing);
 * return <form {...form}>…{state.error ? <Alert tone="danger" role="alert">{state.error}</Alert> : null}</form>;
 * ```
 *
 * Once it's done, its `done` is a toast, and the `<details>` the form sits in, if any, closes with
 * focus back on its summary. An error keeps what was typed, except a secret the server refused.
 * Without JavaScript, or before it has loaded, the form posts to the action as any form does and the
 * page comes back with `state`.
 */
export function useFormAction<S extends ActionResult>(
  action: (prev: S, form: FormData) => Promise<S>,
  options: FormActionOptions<S> = {},
): FormAction<S> {
  const toast = useToast();
  const ref = useRef<HTMLFormElement>(null);
  const mounted = useMounted();
  const initial = {} as S;
  // What the last render was given, for an answer that lands after it.
  const latest = useRef(options);
  latest.current = options;
  const sent = useRef(0);

  const run = (prev: S, data: FormData): Promise<S> => {
    const turn = (sent.current += 1);
    return tellResult(
      () => action(prev, data),
      {
        toast,
        onDone: (result) => {
          const form = ref.current;
          if (form) {
            startTransition(() => requestFormReset(form));
            const details = form.closest("details");
            if (details?.open) {
              details.open = false;
              details.querySelector("summary")?.focus();
            }
          }
          latest.current.onDone?.(result);
        },
        // The form shows `state.error` itself. A secret that was refused is typed again; one that
        // never got there is kept, to send again.
        onError:
          latest.current.errors === "toast"
            ? undefined
            : (_message, _result, answered) => {
                if (answered) clearSecrets(ref.current);
              },
        shown: () => (latest.current.errors === "page" ? mounted.current : showing(ref.current)),
        // With no answer, what the last one left on the page stays: a step's preview, say.
        kept: prev,
        // A form that has gone can't send again itself.
        repeat: latest.current.repeatable
          ? () => {
              if (ref.current) send(data);
              else run(initial, data).catch(() => {});
            }
          : undefined,
        moved: latest.current.moved,
        superseded: () => sent.current !== turn,
      },
      NEXT,
    );
  };
  // On the server the action itself, which React writes into the form for a browser with no
  // JavaScript to post to.
  const [state, dispatch, pending] = useActionState<S, FormData>(
    (typeof window === "undefined" ? action : run) as (
      prev: Awaited<S>,
      form: FormData,
    ) => Promise<S>,
    initial as Awaited<S>,
  );
  const send = (data: FormData) => startTransition(() => dispatch(data));

  // Sent before the page's scripts loaded: the answer came back with a page of its own, on which
  // what the form was in is closed again.
  useEffect(() => {
    const form = ref.current;
    if (!state.error) {
      if (state.done) toast(state.done);
    } else if (options.errors === "toast") {
      toast.error(state.error);
    } else {
      const details = form?.closest("details");
      if (details) details.open = true;
      if (form) focusProblem(form);
    }
    // Once, on arrival; every later answer is told as it lands.
  }, []);

  return {
    state,
    pending,
    form: {
      ref,
      action: dispatch,
      // React resets a form once its `action` has run, refused or not, and loses what was typed.
      onSubmit: (event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        send(new FormData(event.currentTarget, event.nativeEvent.submitter));
      },
    },
    send,
  };
}

export interface ActOptions<R extends ActionResult> {
  /** Runs once it was done: closes what asked for it, say. */
  onDone?: ((result: R) => void) | undefined;
  /** Shows an error where it was asked for. Without it, or once that has gone, it's a toast. */
  onError?: ((message: string, result: R) => void) | undefined;
  /** What `onError` shows it in, when that can close and stay on the page: a `<dialog>`, say. */
  within?: RefObject<HTMLElement | null> | undefined;
  /** As in `FormActionOptions`. */
  repeatable?: boolean | undefined;
  moved?: string | undefined;
}

export type Act = <R extends ActionResult>(call: () => Promise<R>, options?: ActOptions<R>) => void;

/**
 * Runs a server action from a handler: `act(() => archiveThing(id, true), { onDone: close })`. The
 * second value is true while one is on its way.
 */
export function useAct(): [act: Act, pending: boolean] {
  const toast = useToast();
  const [pending, start] = useTransition();
  const mounted = useMounted();
  const asked = useRef(0);
  const act = useCallback<Act>(
    (call, options = {}) => {
      const run = () => {
        const turn = (asked.current += 1);
        start(async () => {
          await tellResult(
            call,
            {
              toast,
              onDone: options.onDone,
              onError: options.onError,
              shown: () => mounted.current && (!options.within || showing(options.within.current)),
              repeat: options.repeatable ? run : undefined,
              moved: options.moved,
              superseded: () => asked.current !== turn,
            },
            NEXT,
          );
        });
      };
      run();
    },
    [toast],
  );
  return [act, pending];
}
