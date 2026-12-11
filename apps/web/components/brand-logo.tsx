import { InitialsTile } from "./list.tsx";

/**
 * A brand's logo (ADR 0029) on its own background, white unless the brand set one, scaled to fit
 * `height` without changing its shape. Decorative where the brand's name is beside it.
 */
export function BrandLogoImage({
  src,
  background,
  height,
  alt = "",
  maxWidth = height * 4,
}: {
  src: string;
  background: string | null;
  height: number;
  alt?: string;
  maxWidth?: number;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border p-1"
      style={{ background: background ?? "#ffffff", height, maxWidth }}
    >
      {/* A plain img: the bytes are served as stored, from our own route, with nothing to optimize. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="block h-full w-auto max-w-full object-contain" />
    </span>
  );
}

/** A brand's icon: its logo in a square tile, or its initials without one. */
export function BrandTile({
  name,
  logo,
  background,
  size = 32,
}: {
  name: string;
  logo: string | null;
  background: string | null;
  size?: number;
}) {
  if (!logo) return <InitialsTile name={name} size={size} />;
  return <BrandLogoImage src={logo} background={background} height={size} maxWidth={size} />;
}
