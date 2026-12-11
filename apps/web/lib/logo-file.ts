import { createHash } from "node:crypto";
import type { LogoType } from "@backcast/db";

/** A brand's logo, at most this many bytes (ADR 0029). */
export const LOGO_MAX_BYTES = 512 * 1024;
/** And between these many pixels on each side. */
export const LOGO_MIN_SIDE = 32;
export const LOGO_MAX_SIDE = 4096;

export interface CheckedLogo {
  contentType: LogoType;
  bytes: Buffer;
  sha256: string;
  width: number;
  height: number;
}

export type LogoCheck = { ok: true; logo: CheckedLogo } | { ok: false; error: string };

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (b: Buffer, sig: readonly number[], at = 0) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (b: Buffer, at: number, len: number) =>
  b.length >= at + len ? b.toString("latin1", at, at + len) : "";

interface Sniffed {
  contentType: LogoType;
  width: number;
  height: number;
  animated: boolean;
}

/** PNG: the IHDR's size, and animated if an acTL chunk comes before the image data. */
function png(b: Buffer): Sniffed | null {
  if (!startsWith(b, PNG) || ascii(b, 12, 4) !== "IHDR" || b.length < 24) return null;
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  let animated = false;
  for (let at = 8; at + 8 <= b.length;) {
    const length = b.readUInt32BE(at);
    const type = ascii(b, at + 4, 4);
    if (type === "acTL") animated = true;
    if (type === "IDAT" || type === "IEND") break;
    at += 12 + length;
  }
  return { contentType: "image/png", width, height, animated };
}

/** JPEG: the size from the first start-of-frame marker. */
function jpeg(b: Buffer): Sniffed | null {
  if (!startsWith(b, [0xff, 0xd8, 0xff])) return null;
  for (let at = 2; at + 9 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] ?? 0;
    // Fill bytes, and markers with no length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    const length = b.readUInt16BE(at + 2);
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return {
        contentType: "image/jpeg",
        height: b.readUInt16BE(at + 5),
        width: b.readUInt16BE(at + 7),
        animated: false,
      };
    }
    if (marker === 0xda) return null;
    at += 2 + length;
  }
  return null;
}

/** WebP: lossy (VP8), lossless (VP8L) or extended (VP8X, which says whether it's animated). */
function webp(b: Buffer): Sniffed | null {
  if (ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP" || b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 ") {
    return {
      contentType: "image/webp",
      width: b.readUInt16LE(26) & 0x3fff,
      height: b.readUInt16LE(28) & 0x3fff,
      animated: false,
    };
  }
  if (chunk === "VP8L") {
    const bits = b.readUInt32LE(21);
    return {
      contentType: "image/webp",
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      animated: false,
    };
  }
  if (chunk === "VP8X") {
    const flags = b[20] ?? 0;
    // An animation chunk makes it animated, whatever the flag says.
    let framed = false;
    for (let at = 12; at + 8 <= b.length;) {
      const type = ascii(b, at, 4);
      if (type === "ANIM" || type === "ANMF") framed = true;
      const size = b.readUInt32LE(at + 4);
      at += 8 + size + (size % 2);
    }
    return {
      contentType: "image/webp",
      width: b.readUIntLE(24, 3) + 1,
      height: b.readUIntLE(27, 3) + 1,
      animated: framed || (flags & 0x02) !== 0,
    };
  }
  return null;
}

/**
 * Checks an uploaded logo (ADR 0029): PNG, JPEG or WebP by its leading bytes, never its name or
 * the browser's claim; not animated; at most 512 KB; 32 to 4096 pixels a side. SVG is refused.
 */
export function checkLogo(bytes: Buffer): LogoCheck {
  if (bytes.length === 0) return { ok: false, error: "Choose an image file." };
  if (bytes.length > LOGO_MAX_BYTES) {
    return { ok: false, error: "The logo is over 512 KB. Export a smaller PNG." };
  }
  const sniffed = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
  if (!sniffed) {
    return {
      ok: false,
      error: "Use a PNG, JPEG or WebP image. SVG isn't accepted: export the logo as a PNG.",
    };
  }
  if (sniffed.animated) return { ok: false, error: "The logo can't be animated." };
  const { width, height } = sniffed;
  if (Math.min(width, height) < LOGO_MIN_SIDE || Math.max(width, height) > LOGO_MAX_SIDE) {
    return {
      ok: false,
      error: `The logo is ${width} × ${height} pixels. Use one between 32 and 4096 pixels on each side.`,
    };
  }
  return {
    ok: true,
    logo: {
      contentType: sniffed.contentType,
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      width,
      height,
    },
  };
}
