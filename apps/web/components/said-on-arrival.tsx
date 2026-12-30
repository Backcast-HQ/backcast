"use client";

import { useToast } from "@backcast/ui";
import { useEffect } from "react";

/**
 * Says what was done, or with `error` why it wasn't, on the page that brought someone here, in a toast, for an action whose form can
 * be sent before the page's scripts load: then only the address carries the answer. Drops the
 * address's parameters, so a reload or Back doesn't say it again.
 */
export function SaidOnArrival({ message, error = false }: { message: string; error?: boolean }) {
  const toast = useToast();
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    if (error) toast.error(message);
    else toast(message);
    // Once, on arrival.
  }, []);
  // React doesn't read what's in a <noscript> as the browser does, so an apostrophe looks changed.
  return <noscript suppressHydrationWarning>{message}</noscript>;
}
