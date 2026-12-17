"use client";

import { useToast } from "@backcast/ui";
import { useEffect } from "react";

/**
 * After an add returns to the brand's Connections page: brings the first new connection into
 * view, without a smooth scroll for people who ask for less motion, puts focus on its name, and
 * says what was connected in the toast's polite live region. Then drops `?added=` from the
 * address (the page takes no other parameter), so a reload or Back doesn't do it again.
 */
export function AddedConnections({ firstId, message }: { firstId: string; message: string }) {
  const toast = useToast();
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The item has scroll-margin for the phone's sticky bar; the name takes focus.
    document
      .getElementById(`connection-${firstId}`)
      ?.scrollIntoView({ block: "start", behavior: still ? "instant" : "smooth" });
    document.getElementById(`connection-${firstId}-name`)?.focus({ preventScroll: true });
    toast(message);
    // Once, on arrival.
  }, []);
  return null;
}
