"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "./icons.tsx";

/** How long a toast stays, unless the pointer or focus is on it. */
const SHOW_MS = 6000;

interface ToastMessage {
  id: number;
  message: string;
}

const ToastContext = createContext<(message: string) => void>(() => {});

/**
 * Says something was done (kit: the ink "Target saved" toast). A confirmation belongs here, not
 * in the form that did it: the form closes or resets, and the toast says what happened, read out
 * through a polite live region that's always on the page. One at a time; a new one replaces it.
 *
 * Put one provider round the signed-in app; `useToast()` gives the function that shows one.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [held, setHeld] = useState(false);
  const show = useCallback((message: string) => {
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message }));
  }, []);
  useEffect(() => {
    if (!toast || held) return;
    const timer = setTimeout(() => setToast(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [toast, held]);
  return (
    <ToastContext value={show}>
      {children}
      {/* A live region, not role="status", so it never competes with a page's own status line. */}
      <div
        aria-live="polite"
        aria-atomic="true"
        data-testid="toast"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center print:hidden"
      >
        {toast ? (
          <div
            key={toast.id}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            className="pointer-events-auto flex max-w-full items-center gap-3 rounded-[10px] bg-tip px-3.5 py-3 text-sm text-tip-text shadow-[0_8px_24px_rgb(13_26_23/0.18)]"
          >
            <Icon name="check" strokeWidth={2} className="shrink-0 text-tip-icon" />
            <span className="min-w-0">{toast.message}</span>
          </div>
        ) : null}
      </div>
    </ToastContext>
  );
}

/** Shows a toast saying something was done, such as "Saved.". */
export function useToast(): (message: string) => void {
  return useContext(ToastContext);
}
