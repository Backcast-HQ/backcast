// Light or dark. A saved choice wins; with none, the system setting decides. The choice lives in
// localStorage so the script in the root layout can apply it before first paint.

export const THEME_KEY = "backcast-theme";
export type Theme = "light" | "dark";

/** The browser chrome color for each theme: the kit's canvas. */
export const THEME_COLORS: Record<Theme, string> = { light: "#f4f6f3", dark: "#0d1a17" };

export function resolveTheme(saved: string | null, systemDark: boolean): Theme {
  if (saved === "light" || saved === "dark") return saved;
  return systemDark ? "dark" : "light";
}

/** Reads the saved choice; null when there is none or storage is blocked. */
export function savedTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

/** Applies a theme to the page: the `dark` class and the browser's theme color. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}

/**
 * Runs inline in <head>, before the page paints, so a dark page never flashes light. Keep it in
 * step with resolveTheme, savedTheme and applyTheme.
 */
export const THEME_SCRIPT = `(function(){var s=null;try{s=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}var d=s==="dark"||(s!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?${JSON.stringify(THEME_COLORS.dark)}:${JSON.stringify(THEME_COLORS.light)})})()`;
