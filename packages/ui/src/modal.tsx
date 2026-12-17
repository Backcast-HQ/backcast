"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";

/**
 * A modal `<dialog>` opened by a button, for a focused create or edit task. The browser keeps
 * focus inside it, Escape closes it, and closing returns focus to the button. A click on the
 * backdrop closes it too.
 *
 * `locked` keeps it open against Escape, the back gesture and the backdrop, so only its own
 * buttons close it: set it while a send is on its way (closing would drop the answer) or while it
 * shows something that can't be shown again.
 *
 * A change of title while it's open (the next step of a task) moves focus to the title.
 *
 * The content is mounted only while it's open, so each opening starts afresh. `children` gets a
 * function that closes it; `onClosed` runs after it has closed, however it was closed.
 */
export function Modal({
  trigger,
  title,
  description,
  locked = false,
  onClosed,
  className,
  children,
}: {
  trigger: (open: () => void) => ReactNode;
  title: ReactNode;
  description?: ReactNode;
  locked?: boolean;
  onClosed?: () => void;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Where the last press began: a click counts as on the backdrop only if it began there too,
  // so a text selection dragged out of a field doesn't close the form.
  const pressedOnBackdrop = useRef(false);
  const titleId = useId();
  const descId = useId();
  const [open, setOpen] = useState(false);
  // Set by `close()`, the only way a locked dialog may close.
  const closing = useRef(false);
  const close = () => {
    closing.current = true;
    dialog.current?.close();
  };
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  // When the dialog moves on to its next step (a form becomes its result), its title changes:
  // focus the title, so the new step is read out from the top rather than mid-way.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef<ReactNode>(null);
  useEffect(() => {
    if (!open) {
      shownTitle.current = null;
      return;
    }
    if (shownTitle.current !== null && shownTitle.current !== title) heading.current?.focus();
    shownTitle.current = title;
  }, [open, title]);
  return (
    <>
      {trigger(() => setOpen(true))}
      {open ? (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
          onKeyDown={(e) => {
            // A canceled Escape sends no close request. (The browser lets a page refuse only
            // one close request per user activation, so refusing `cancel` alone isn't enough.)
            if (locked && e.key === "Escape") e.preventDefault();
          }}
          onCancel={(e) => {
            if (locked) e.preventDefault();
          }}
          onClose={(e) => {
            // A dialog opened from inside this one closing: React passes its close up the tree.
            if (e.target !== e.currentTarget) return;
            const meant = closing.current;
            closing.current = false;
            // A close request the browser wouldn't let us refuse, such as a second back gesture:
            // open it again, as it was.
            if (locked && !meant) {
              dialog.current?.showModal();
              return;
            }
            setOpen(false);
            onClosed?.();
          }}
          onPointerDown={(e) => {
            pressedOnBackdrop.current = e.target === dialog.current;
          }}
          onClick={(e) => {
            // The dialog itself, outside the panel, is the backdrop. The panel scrolls, not the
            // dialog, so a click on a scrollbar never lands here.
            if (!locked && pressedOnBackdrop.current && e.target === dialog.current) close();
          }}
          className={cn(
            "m-auto max-h-none w-[min(480px,calc(100vw-32px))] max-w-none overflow-hidden rounded-lg border border-border bg-surface p-0 text-text shadow-[0_8px_24px_rgb(var(--shadow-color)/0.18)] backdrop:bg-black/50",
            className,
          )}
        >
          <div className="flex max-h-[calc(100dvh-40px)] flex-col gap-4 overflow-y-auto p-5">
            <div className="flex flex-col gap-1.5">
              <h2
                id={titleId}
                ref={heading}
                tabIndex={-1}
                className="font-display text-lg font-bold focus-visible:outline-none"
              >
                {title}
              </h2>
              {description ? (
                <p id={descId} className="text-sm text-text-2">
                  {description}
                </p>
              ) : null}
            </div>
            {children(close)}
          </div>
        </dialog>
      ) : null}
    </>
  );
}

/** A dialog's buttons: Cancel then the action, stacked with the action on top on a phone. */
export function ModalButtons({
  onCancel,
  cancelLabel = "Cancel",
  busy = false,
  children,
}: {
  onCancel?: () => void;
  cancelLabel?: string;
  /** A send is on its way: Cancel waits for its answer. */
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      {onCancel ? (
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </Button>
      ) : null}
      {children}
    </div>
  );
}
