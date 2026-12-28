"use client";

import { useToast } from "@backcast/ui";
import { useEffect } from "react";

/**
 * Says what was done on the page that brought someone here, in a toast, for an action whose form can
 * be sent before the page's scripts load: then only the address carries the answer. Drops the
 * address's parameters, so a reload or Back doesn't say it again.
 */
export function SaidOnArrival({ message }: { message: string }) {
  const toast = useToast();
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    toast(message);
    // Once, on arrival.
  }, []);
  return <noscript>{message}</noscript>;
}
