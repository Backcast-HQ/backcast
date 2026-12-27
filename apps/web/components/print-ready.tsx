"use client";

import { CHART_LOADING_SELECTOR, CHART_TIMEOUT_MS } from "@backcast/ui";
import { useEffect } from "react";

/** How often the page looks again at what it's waiting for. */
const LOOK_EVERY_MS = 50;

/**
 * For a share page a renderer prints (`?print=1`, ADR 0059): light colors, whatever the system
 * says, and `data-ready="true"` on <body> once there's nothing left to draw. The numbers, errors
 * and empty states come with the page; this waits for the charts, the fonts and the logo. A chart
 * gives up on its own (`loadChart`), and so do the rest here, so the mark always comes.
 */
export function PrintReady() {
  useEffect(() => {
    document.documentElement.classList.remove("dark");
    let stopped = false;
    let fonts = false;
    let waitedLongEnough = false;
    void document.fonts.ready.then(() => (fonts = true));
    const patience = setTimeout(() => (waitedLongEnough = true), CHART_TIMEOUT_MS);
    // An image that failed is complete too.
    const loaded = () => fonts && [...document.images].every((i) => i.complete);
    const settled = () =>
      document.querySelector(CHART_LOADING_SELECTOR) === null && (loaded() || waitedLongEnough);
    // Seen settled twice in a row: a chart's flags are placed just after it draws.
    let before = false;
    const look = () => {
      if (stopped) return;
      const now = settled();
      if (now && before) {
        document.body.dataset.ready = "true";
        clearTimeout(patience);
        return;
      }
      before = now;
      setTimeout(look, LOOK_EVERY_MS);
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(patience);
      delete document.body.dataset.ready;
    };
  }, []);
  return null;
}
