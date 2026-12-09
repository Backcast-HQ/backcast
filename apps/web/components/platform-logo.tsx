import { Icon } from "@backcast/ui";
import { platformTile } from "../lib/platform-marks.ts";
import { InitialsTile } from "./list.tsx";

/**
 * A platform's logo in a tile the size of the kit's initials tile. Marks sit on a white tile in
 * both themes, so a dark mark never disappears on the dark surface; CSV gets the neutral file icon;
 * Google clients get a neutral "G"; any platform without a mark gets initials. Always decorative: show the name next to it.
 */
export function PlatformLogo({
  platform,
  name,
  size = 32,
}: {
  /** A provider id (`google-ads`) or an Apps page kind (`meta`). */
  platform: string;
  /** The platform's name, for the initials fallback. */
  name: string;
  size?: number;
}) {
  const tile = platformTile(platform);
  if (tile.kind === "initials") return <InitialsTile name={tile.text ?? name} size={size} />;
  const glyph = Math.round(size * 0.6);
  if (tile.kind === "file") {
    return (
      <span
        aria-hidden="true"
        data-platform-logo={platform}
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-md bg-sunken text-text-2"
      >
        <Icon name="report" size={glyph} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-platform-logo={platform}
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-md border border-border bg-white"
    >
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill={tile.mark.hex}
        focusable="false"
        aria-hidden="true"
      >
        <path d={tile.mark.path} />
      </svg>
    </span>
  );
}
