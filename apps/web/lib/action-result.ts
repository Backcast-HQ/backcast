// What a server action answers, and how that answer is told to whoever asked (docs/ui.md, "Telling
// people what happened"). Plain functions, for the server actions, the hooks in use-action.ts and
// their tests.

/**
 * What every server action answers. An action adds fields of its own beside these: what was typed,
 * to keep after an error, or a result that stays on the page, such as a new key.
 */
export interface ActionResult {
  /**
   * What was done, for a toast: a sentence in the past tense naming the thing, "API key “Looker”
   * revoked." Left out when the page shows the result itself.
   */
  done?: string | undefined;
  /** Why it wasn't done, and what to do about it, in words for the person. */
  error?: string | undefined;
  /** The form field the error is about, which the form marks and gives focus. */
  field?: string | undefined;
  /**
   * With an error: nothing was done, for a reason that may pass (the queue couldn't be reached), so
   * **Try again** makes sense.
   */
  again?: true | undefined;
}

const MAX_NAME = 60;

/** A person's name or email in a sentence, on one line and cut to a readable length. */
export function short(name: string): string {
  const chars = [...name.replace(/\s+/g, " ").trim()];
  if (chars.length <= MAX_NAME) return chars.join("");
  return `${chars
    .slice(0, MAX_NAME - 1)
    .join("")
    .trimEnd()}…`;
}

/** Anything else's name in a sentence: “Looker”. Names are data, from people and platforms. */
export const quoted = (name: string) => `“${short(name)}”`;

/** What to say when an action gave no answer: the connection dropped, or it failed on the server. */
export const NO_ANSWER = {
  /** Safe to do again whether or not it was done. */
  repeatable: "Something went wrong before Backcast could answer. Try again.",
  /** It may have been done. */
  once: "Something went wrong before Backcast could answer, so it may not have been saved. Reload the page to check before you try again.",
  /** The page is from before an update, so nothing ran. */
  outdated:
    "Backcast was updated after you opened this page, so nothing was changed. Reload it and try again.",
  /** The page would have shown "not found", but whatever asked has gone from it. */
  gone: "That isn't there any more, or it isn't yours to open. Reload the page.",
} as const;

/** The parts of `Toast` this needs (@backcast/ui). */
export interface Tell {
  (message: string): void;
  error: (message: string, options?: { retry?: (() => void) | undefined }) => void;
}

export interface TellOptions<R extends ActionResult> {
  toast: Tell;
  /** Runs once it was done, before the toast: closing the dialog, say. */
  onDone?: ((result: R) => void) | undefined;
  /**
   * Shows an error where the action was asked for. Without it, errors are toasts. `answered` is
   * false when the action gave no answer of its own.
   */
  onError?: ((message: string, result: R, answered: boolean) => void) | undefined;
  /** Whether that place is still on the page to show it. */
  shown?: (() => boolean) | undefined;
  /** Whether the person has asked again since, so this answer is old news. */
  superseded?: (() => boolean) | undefined;
  /**
   * Does it again, for **Try again**: only where doing it twice comes to the same as doing it once,
   * since an action that gave no answer may have been done. It's offered then, and with an error
   * the action says may pass (`again`); never for a refusal.
   */
  repeat?: (() => void) | undefined;
  /** What to say when the action was done and went on to another page. */
  moved?: string | undefined;
  /** The answer before this one, whose own fields are kept when this one never comes. */
  kept?: R | undefined;
}

/** How long after an error the place it was put is checked again: see `tellResult`. */
export const CHECK_AGAIN_MS = 500;

/** Where a redirect Next threw goes, or null for anything else. Next has no public reader for it. */
function redirectTo(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) return null;
  return digest.split(";").slice(2, -2).join(";");
}

const isNotFound = (error: unknown) => {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;");
};

/**
 * Runs an action and tells the person what became of it, once: from the action's own answer, so it's
 * told whether or not the form or button that asked is still on the page. A success is its `done`,
 * in a toast. An error is shown where it was asked for while that's on the page, and is a toast
 * otherwise.
 *
 * The answer comes back as it was, or, when there was none, as an error saying so. A redirect or a
 * "not found" is Next's to act on and is thrown on, `moved` said first.
 */
export async function tellResult<R extends ActionResult>(
  call: () => Promise<R>,
  { toast, onDone, onError, shown = () => true, superseded, repeat, moved, kept }: TellOptions<R>,
  next: { rethrow: (error: unknown) => void; isOutdated: (error: unknown) => boolean },
): Promise<R> {
  let result: R;
  let answered = true;
  let retry: (() => void) | undefined;
  try {
    result = await call();
  } catch (error) {
    const to = redirectTo(error);
    // Not on the way to signing in: then nothing was done.
    if (to !== null && moved && !/^\/(sign-in|operate-as)\b/.test(to)) toast(moved);
    if (isNotFound(error) && !shown()) toast.error(NO_ANSWER.gone);
    next.rethrow(error);
    console.error(error);
    answered = false;
    const outdated = next.isOutdated(error);
    retry = outdated ? undefined : repeat;
    result = {
      ...kept,
      done: undefined,
      field: undefined,
      again: undefined,
      error: outdated ? NO_ANSWER.outdated : repeat ? NO_ANSWER.repeatable : NO_ANSWER.once,
    } as R;
  }
  const { error, done } = result;
  if (error) {
    if (result.again) retry = repeat;
    const say = () => toast.error(error, { retry });
    if (onError && shown()) {
      onError(error, result, answered);
      // The answer may have come with a new page that no longer has the place it was put.
      setTimeout(() => {
        if (!shown() && !superseded?.()) say();
      }, CHECK_AGAIN_MS);
    } else say();
  } else {
    onDone?.(result);
    if (done) toast(done);
  }
  return result;
}
