"use client";

import { Icon } from "@backcast/ui";
import { useEffect, useSyncExternalStore } from "react";
import { applyTheme, resolveTheme, savedTheme, THEME_KEY } from "../lib/theme.ts";

// The `dark` class on <html> is the source of truth; the theme script set it before hydration.
function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
const isDark = () => document.documentElement.classList.contains("dark");

export function ThemeToggle() {
  // On the server we can't know; render the light label and settle on hydration.
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const next = dark ? "light" : "dark";

  // With no saved choice, follow the system setting as it changes.
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(resolveTheme(savedTheme(), query.matches));
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return (
    <button
      type="button"
      onClick={() => {
        applyTheme(next);
        try {
          localStorage.setItem(THEME_KEY, next);
        } catch {
          // Storage blocked: the choice lasts for this page only.
        }
      }}
      className="flex h-10 w-full items-center gap-2.5 rounded-sm border border-border px-2.5 text-sm text-text-2 hover:bg-ghost-hover"
    >
      <Icon name={dark ? "sun" : "moon"} />
      {dark ? "Light mode" : "Dark mode"}
    </button>
  );
}
