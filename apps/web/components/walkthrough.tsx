"use client";

import { Button, cn, Icon } from "@backcast/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { WalkthroughStep } from "../lib/walkthrough.ts";

/**
 * Who closed it in this page's lifetime: a layout the router kept from before the close may still
 * say it's their first visit, and mustn't open it by itself again. Kept by person, since signing out
 * and in as someone else doesn't reload the page.
 */
let closedBy: string | null = null;

/** Opens the walkthrough; null outside a workspace, where there's none. */
const OpenWalkthrough = createContext<(() => void) | null>(null);

/**
 * The first-login walkthrough (issue #185): a few short steps on how Backcast works, in a modal
 * `<dialog>`, so focus stays inside, Escape closes it and focus goes back where it was. It opens by
 * itself on `firstVisit`, once; Skip, the close button, Escape, the backdrop and Done all close it,
 * and closing it the first time tells the server (`onSeen`), so it doesn't open by itself again.
 * The menu's "How Backcast works" (`WalkthroughButton`) opens it again at any time.
 *
 * Left and right arrow keys move between steps too. Each step is read out as it shows (a polite
 * live region), and focus stays on the button that moved it, so Next can be pressed straight
 * through.
 */
export function WalkthroughProvider({
  userId,
  steps,
  firstVisit,
  onSeen,
  children,
}: {
  /** The person signed in. */
  userId: string;
  steps: readonly WalkthroughStep[];
  firstVisit: boolean;
  onSeen: () => Promise<void>;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const pressedOnBackdrop = useRef(false);
  const seen = useRef(!firstVisit);
  const autoOpened = useRef(false);
  const titleId = useId();
  const stepId = useId();
  const [index, setIndex] = useState(0);

  const open = useCallback(() => {
    setIndex(0);
    if (!dialog.current?.open) dialog.current?.showModal();
    // Start on Next, not the close button the browser would pick.
    next.current?.focus();
  }, []);
  const close = () => dialog.current?.close();

  useEffect(() => {
    if (firstVisit && closedBy !== userId && !autoOpened.current && steps.length > 0) {
      autoOpened.current = true;
      open();
    }
  }, [firstVisit, open, steps.length, userId]);

  const go = (to: number) => {
    const clamped = Math.max(0, Math.min(steps.length - 1, to));
    setIndex(clamped);
    // Back is gone on the first step: Next has focus there, never the page behind.
    if (clamped === 0) next.current?.focus();
  };

  const step = steps[index];
  if (!step) return <OpenWalkthrough.Provider value={null}>{children}</OpenWalkthrough.Provider>;
  const last = index === steps.length - 1;

  return (
    <OpenWalkthrough.Provider value={open}>
      {children}
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        aria-describedby={stepId}
        data-walkthrough={firstVisit ? "first" : "seen"}
        onClose={() => {
          closedBy = userId;
          if (seen.current) return;
          seen.current = true;
          // Best effort: if it fails, it opens once more next visit.
          onSeen().catch(() => undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") go(index + 1);
          else if (e.key === "ArrowLeft") go(index - 1);
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          pressedOnBackdrop.current = e.target === dialog.current;
        }}
        onClick={(e) => {
          if (pressedOnBackdrop.current && e.target === dialog.current) close();
        }}
        className="m-auto max-h-none w-[min(440px,calc(100vw-32px))] max-w-none overflow-hidden rounded-lg border border-border bg-surface p-0 text-text shadow-[0_8px_24px_rgb(var(--shadow-color)/0.18)] backdrop:bg-black/50"
      >
        <div className="flex max-h-[calc(100dvh-40px)] flex-col gap-5 overflow-y-auto p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="label-mono">
              How Backcast works
            </h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              onClick={close}
              className="-my-2 -mr-2 text-text-2"
            >
              <Icon name="close" />
            </Button>
          </div>

          <div id={stepId} aria-live="polite" className="flex flex-col gap-3">
            <span
              aria-hidden
              className="flex size-11 items-center justify-center rounded-md bg-sunken text-action"
            >
              <Icon name={step.icon} size={22} />
            </span>
            <h3 className="font-display text-xl leading-tight font-bold tracking-[-0.01em]">
              {step.title}
            </h3>
            <p className="text-sm leading-relaxed text-text-2">{step.body}</p>
            <p className="label-mono normal-case tracking-normal">
              Step {index + 1} of {steps.length}
            </p>
          </div>

          <ol aria-hidden className="flex gap-1.5">
            {steps.map((s, i) => (
              <li
                key={s.id}
                className={cn("h-1.5 flex-1 rounded-full", i <= index ? "bg-action" : "bg-sunken")}
              />
            ))}
          </ol>

          <div className="flex items-center justify-between gap-2">
            {last ? (
              <span />
            ) : (
              <Button variant="ghost" onClick={close} className="-ml-2 px-2">
                Skip
              </Button>
            )}
            <div className="flex gap-2">
              {index > 0 ? (
                <Button variant="secondary" onClick={() => go(index - 1)}>
                  Back
                </Button>
              ) : null}
              <Button ref={next} onClick={() => (last ? close() : go(index + 1))}>
                {last ? "Done" : "Next"}
              </Button>
            </div>
          </div>
        </div>
      </dialog>
    </OpenWalkthrough.Provider>
  );
}

/** The menu's way back into the walkthrough. Nothing where there's no walkthrough. */
export function WalkthroughButton() {
  const open = useContext(OpenWalkthrough);
  if (!open) return null;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={open}
      className="flex h-10 w-full items-center gap-2.5 rounded-sm px-2.5 text-sm text-text-2 hover:bg-ghost-hover"
    >
      <Icon name="help" />
      How Backcast works
    </button>
  );
}
