"use client";

import { useToast } from "@backcast/ui";
import { useCallback } from "react";

/**
 * Copies text and says so in a toast: the one "copied" for every copy button. The text shows on the
 * page too, since a browser can refuse, and then the toast says to copy it by hand (`what` names
 * it: "link", "key").
 *
 * Call it inside the click. The text may be a promise, for a link that's only fetched when it's
 * asked for: the browser takes the promise, so it still counts the copy as the person's own. When
 * that promise fails, nothing is said here, as whatever fetched it has said why. Answers whether it
 * was copied.
 */
export function useCopy(what: string): (text: string | Promise<string>) => Promise<boolean> {
  const toast = useToast();
  return useCallback(
    async (text) => {
      try {
        if (typeof text === "string" || typeof ClipboardItem === "undefined") {
          await navigator.clipboard.writeText(await text);
        } else {
          const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
          await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
        }
        toast("Copied to the clipboard.");
        return true;
      } catch {
        const had = await Promise.resolve(text).then(
          () => true,
          () => false,
        );
        if (had) toast.error(`Couldn't copy. Select the ${what} and copy it yourself.`);
        return false;
      }
    },
    [toast, what],
  );
}
