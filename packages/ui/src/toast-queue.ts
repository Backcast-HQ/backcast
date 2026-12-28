// Which toasts are up, and where, as plain data: the provider (toast.tsx) draws them.

export interface ToastItem {
  id: number;
  /** A success goes by itself; an error stays until it's closed. */
  tone: "success" | "error";
  message: string;
  /** Does it again. Only for something safe to do twice. */
  retry?: (() => void) | undefined;
}

/** How many are on the screen at once. */
export const MAX_SHOWN = 3;

/**
 * The toasts once `next` is added, last. The same words said again replace the earlier ones, and
 * past `MAX_SHOWN` the oldest confirmations go first. An error never goes until it's closed.
 */
export function withToast(toasts: readonly ToastItem[], next: ToastItem): ToastItem[] {
  const list = toasts.filter((t) => t.tone !== next.tone || t.message !== next.message);
  list.push(next);
  while (list.length > MAX_SHOWN) {
    const oldest = list.findIndex((t) => t.tone === "success" && t !== next);
    if (oldest === -1) break;
    list.splice(oldest, 1);
  }
  return list;
}

/** The ones on the screen, the newest last, and how many wait behind them. */
export function shownToasts(toasts: readonly ToastItem[]): { shown: ToastItem[]; more: number } {
  const shown = toasts.slice(-MAX_SHOWN);
  return { shown, more: toasts.length - shown.length };
}

/**
 * How long a confirmation stays: six seconds, or longer when it takes longer to read. The pointer
 * or keyboard focus on it holds it past that.
 */
export function showMs(message: string): number {
  return Math.max(6000, message.length * 80);
}

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const over = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Which edge of the screen the toasts belong at, so they never sit on what has keyboard focus: the
 * foot, or the top while the focused control would be under them there. Where they'd cover it at
 * either edge (a control as tall as the screen), the foot.
 */
export function toastSide(side: "bottom" | "top", toasts: Box, focused: Box): "bottom" | "top" {
  const atTop: Box = { ...toasts, top: 0, bottom: toasts.bottom - toasts.top + 32 };
  if (side === "bottom") return over(focused, toasts) && !over(focused, atTop) ? "top" : "bottom";
  return over(focused, toasts) ? "bottom" : "top";
}
