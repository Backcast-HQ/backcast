"use client";

import { useLayoutEffect } from "react";
import { applyTheme, resolveTheme, savedTheme } from "../lib/theme.ts";

/**
 * Applies the theme once the page mounts, for a page the inline theme script never ran on: when a
 * page isn't found or fails before its HTML is sent, the browser draws the whole document itself,
 * and a script put in that way doesn't run. Everywhere else the script has done this already, and
 * it changes nothing.
 */
export function ThemeOnMount() {
  useLayoutEffect(() => {
    applyTheme(resolveTheme(savedTheme(), matchMedia("(prefers-color-scheme: dark)").matches));
  }, []);
  return null;
}
