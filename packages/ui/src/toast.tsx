"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn.ts";
import { focusOn, shows } from "./focus.ts";
import { Icon } from "./icons.tsx";
import { showMs, shownToasts, toastSide, withToast, type ToastItem } from "./toast-queue.ts";

export interface ToastErrorOptions {
  /** Offers **Try again**, which does it again. Only for something safe to do twice. */
  retry?: (() => void) | undefined;
}

/** Says what happened: `toast("Saved.")`, or `toast.error("Couldn't save it.", { retry })`. */
export interface Toast {
  (message: string): void;
  error: (message: string, options?: ToastErrorOptions) => void;
}

const silent: Toast = Object.assign(() => {}, { error: () => {} });
const ToastContext = createContext<Toast>(silent);

/**
 * How long a toast waits before it shows. What raised it often closes a dialog in the same moment,
 * which moves the toasts to another part of the page, and a live region has to be in its place
 * before its words arrive for a screen reader to say them.
 */
const SETTLE_MS = 100;

/** Where toasts go: the innermost open modal dialog, since everything outside one is inert. */
function toastHost(): HTMLElement {
  return [...document.querySelectorAll<HTMLElement>("dialog:modal")].at(-1) ?? document.body;
}

/**
 * Says what became of something a person did (docs/ui.md, "Telling people what happened"). A
 * success goes by itself, held once the pointer moves onto it or keyboard focus is on it; an error
 * stays until it's closed. Up to three show at once. Each is read out once, through a polite live
 * region that's always on the page.
 *
 * The toasts are in an element of their own at the end of the page. It moves into a modal dialog
 * while one is open, over it and usable, and back out as it closes. It sits at the foot of the
 * screen, or at the top while it would cover the focused control.
 *
 * Put one provider round the signed-in app; `useToast()` gives the function that shows one. That
 * function never changes and outlives whatever called it, so an answer that lands after its form
 * has gone can still be told.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [held, setHeld] = useState(false);
  const [side, setSide] = useState<"bottom" | "top">("bottom");
  const [region, setRegion] = useState<HTMLElement | null>(null);
  // The control focus came from, to give it back to when a toast it moved to is closed.
  const cameFrom = useRef<HTMLElement | null>(null);

  const [toast] = useState<Toast>(() => {
    let id = 0;
    const show = (tone: ToastItem["tone"], message: string, retry?: () => void) => {
      id += 1;
      const next: ToastItem = { id, tone, message, retry };
      setTimeout(() => setToasts((prev) => withToast(prev, next)), SETTLE_MS);
    };
    return Object.assign((message: string) => show("success", message), {
      error: (message: string, options?: ToastErrorOptions) =>
        show("error", message, options?.retry),
    });
  });
  const remove = useCallback(
    (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id)),
    [],
  );

  useEffect(() => {
    // A tag of its own: in a dialog it sits among the dialog's parts, and is none of them.
    const el = document.createElement("toast-region");
    el.setAttribute("aria-live", "polite");
    el.dataset.toasts = "";
    const place = () => {
      const host = toastHost();
      if (el.parentElement !== host) host.append(el);
    };
    place();
    setRegion(el);
    // A dialog opening or closing changes its `open`. One taken off the page while it's open takes
    // the toasts with it, which is all the other changes are watched for.
    const observer = new MutationObserver((changes) => {
      if (!el.isConnected || changes.some((c) => c.type === "attributes")) place();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["open"],
    });
    return () => {
      observer.disconnect();
      el.remove();
    };
  }, []);

  // Never on the focused control, as focus moves and as toasts come.
  useLayoutEffect(() => {
    if (toasts.length === 0) {
      setSide("bottom");
      setHeld(false);
      return;
    }
    const avoid = () => {
      const list = region?.firstElementChild;
      const focused = document.activeElement;
      if (!list || !focused || focused === document.body || list.contains(focused)) return;
      setSide((now) =>
        toastSide(now, list.getBoundingClientRect(), focused.getBoundingClientRect()),
      );
    };
    avoid();
    // Once the browser has scrolled to what took focus.
    const moved = () => requestAnimationFrame(avoid);
    document.addEventListener("focusin", moved);
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("focusin", moved);
      window.removeEventListener("resize", moved);
    };
  }, [toasts, region]);

  // Closed from the keyboard, focus goes on to the next toast. Otherwise, or with none left, it
  // goes back to where it was, or to the page's heading if that has gone.
  const close = (id: number, button: HTMLElement) => {
    const all = [...(region?.querySelectorAll<HTMLElement>("[data-toast]") ?? [])];
    const at = all.findIndex((el) => el.contains(button));
    const next = button.matches(":focus-visible") ? (all[at + 1] ?? all[at - 1]) : undefined;
    const back = cameFrom.current;
    const target =
      next?.querySelector<HTMLElement>("[data-toast-close]") ??
      (back?.isConnected && shows(back)
        ? back
        : document.querySelector<HTMLElement>("dialog:modal h2, main h1, main"));
    if (target) focusOn(target, { preventScroll: true });
    remove(id);
  };

  const { shown, more } = shownToasts(toasts);
  const list = (
    <div
      data-toast-list
      data-side={side}
      // Moved onto it, not `pointerenter`: a toast that comes up under a still pointer would be held
      // for good, over whatever is behind it.
      onPointerMove={() => setHeld(true)}
      onPointerLeave={(e) => setHeld(e.currentTarget.contains(document.activeElement))}
      onFocus={(e) => {
        setHeld(true);
        const from = e.relatedTarget;
        if (from instanceof HTMLElement && !e.currentTarget.contains(from)) cameFrom.current = from;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false);
      }}
      className="fixed inset-x-4 z-[60] mx-auto flex w-fit max-w-[28rem] flex-col gap-2 data-[side=bottom]:bottom-4 data-[side=top]:top-4 print:hidden"
    >
      {more > 0 ? (
        <p className="self-center rounded-md bg-tip px-2.5 py-1 text-xs text-tip-text">
          {more === 1 ? "1 earlier message" : `${more} earlier messages`} behind these
        </p>
      ) : null}
      {shown.map((t) => (
        <ToastCard key={t.id} toast={t} held={held} onClose={close} onExpire={remove} />
      ))}
    </div>
  );
  return (
    <ToastContext value={toast}>
      {children}
      {region ? createPortal(shown.length > 0 ? list : null, region) : null}
    </ToastContext>
  );
}

function ToastCard({
  toast,
  held,
  onClose,
  onExpire,
}: {
  toast: ToastItem;
  held: boolean;
  onClose: (id: number, button: HTMLElement) => void;
  onExpire: (id: number) => void;
}) {
  const { id, tone, message, retry } = toast;
  const error = tone === "error";
  useEffect(() => {
    if (error || held) return;
    const timer = setTimeout(() => onExpire(id), showMs(message));
    return () => clearTimeout(timer);
  }, [id, error, message, held, onExpire]);
  return (
    <div
      data-toast={tone}
      data-testid="toast"
      className={cn(
        "flex items-start gap-3 rounded-[10px] border py-1.5 pr-1.5 pl-3.5 text-sm shadow-[0_8px_24px_rgb(var(--shadow-color)/0.18)] motion-safe:animate-[toast-in_160ms_ease-out]",
        error ? "border-danger bg-danger-bg text-text" : "border-tip bg-tip text-tip-text",
      )}
    >
      <Icon
        name={error ? "alert" : "check"}
        strokeWidth={2}
        className={cn("mt-1.5 shrink-0", error ? "text-danger" : "text-tip-icon")}
      />
      <span className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">{message}</span>
      {/* Not part of what's read out as it appears. */}
      <span aria-live="off" className="flex shrink-0 items-center gap-1">
        {retry ? (
          <button
            type="button"
            onClick={(e) => {
              onClose(id, e.currentTarget);
              retry();
            }}
            className="h-8 rounded-sm px-2 font-semibold whitespace-nowrap underline underline-offset-2"
          >
            Try again
          </button>
        ) : null}
        <button
          type="button"
          data-toast-close
          aria-label="Close this message"
          onClick={(e) => onClose(id, e.currentTarget)}
          className={cn(
            "inline-flex size-8 items-center justify-center rounded-sm",
            error ? "" : "focus-visible:outline-tip-text focus-visible:-outline-offset-2",
          )}
        >
          <Icon name="close" size={16} />
        </button>
      </span>
    </div>
  );
}

/** Says what became of something: `toast("Saved.")`, `toast.error("Couldn't save it.")`. */
export function useToast(): Toast {
  return useContext(ToastContext);
}
