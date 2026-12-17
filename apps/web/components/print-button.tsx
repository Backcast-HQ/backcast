"use client";

import { Button } from "@backcast/ui";
import { useEffect } from "react";

/**
 * Opens the browser's print dialog, where the report can also be saved as a PDF. In a page header
 * it's `sm`, like the header's other buttons; beside a row of 40 px controls, `md`.
 */
export function PrintButton({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <Button type="button" variant="secondary" size={size} onClick={() => window.print()}>
      Print or save as PDF
    </Button>
  );
}

/**
 * Prints in the light theme whatever theme is on screen: browsers drop background colors when
 * printing but keep text colors, so the dark theme's light text would vanish on white paper. The
 * class comes off just before printing (the button or the browser's own Print) and goes back after;
 * the chart redraws with it.
 */
export function PrintInLight() {
  useEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => {
      wasDark = root.classList.contains("dark");
      if (wasDark) root.classList.remove("dark");
    };
    const after = () => {
      if (wasDark) root.classList.add("dark");
      wasDark = false;
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
    };
  }, []);
  return null;
}
