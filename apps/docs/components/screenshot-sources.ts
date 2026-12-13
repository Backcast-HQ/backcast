// Where <Screenshot>'s pictures come from (components/screenshot.tsx). CI takes them from the demo
// workspace (apps/web/e2e/docs-screenshots.spec.ts) into public/screenshots as
// `<name>-<desktop|phone>-<light|dark>.png`, at the sizes below.

/** Below this width the reader is on a phone and sees the phone shot. Keep global.css in step. */
export const PHONE_MAX_WIDTH = 639;

export const SHOT_SIZES = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 375, height: 812 },
} as const;

export const SHOT_THEMES = ["light", "dark"] as const;
export type ShotWidth = keyof typeof SHOT_SIZES;
export type ShotTheme = (typeof SHOT_THEMES)[number];

export function screenshotSrc(name: string, width: ShotWidth, theme: ShotTheme): string {
  return `/screenshots/${name}-${width}-${theme}.png`;
}

/** One <picture> per theme: the phone shot on a narrow screen, the desktop shot otherwise. */
export function screenshotPictures(name: string) {
  return SHOT_THEMES.map((theme) => ({
    theme,
    className: `tp-shot-${theme}`,
    phone: {
      media: `(max-width: ${PHONE_MAX_WIDTH}px)`,
      srcSet: screenshotSrc(name, "phone", theme),
      ...SHOT_SIZES.phone,
    },
    desktop: { src: screenshotSrc(name, "desktop", theme), ...SHOT_SIZES.desktop },
  }));
}
