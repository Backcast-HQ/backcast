import { brandThemeCss } from "../lib/brand-theme.ts";

/**
 * A brand's theme (ADR 0029): its accent's tokens for light and dark, as a style element that
 * outranks Contour's own while it's on the page. Nothing for a brand with no accent.
 *
 * A plain style element, with no href or precedence: React would hoist one with those into the
 * head and keep it after the brand's pages unmount, carrying the theme onto workspace pages.
 * It also relies on the brand's pages unmounting when they're left: with Cache Components on,
 * Next keeps a left route mounted but hidden, and its style would stay in force. A test fails if
 * `cacheComponents` is turned on, so this is revisited first.
 */
export function BrandTheme({ accent }: { accent: string | null | undefined }) {
  const css = brandThemeCss(accent);
  return css ? <style data-brand-theme="">{css}</style> : null;
}
