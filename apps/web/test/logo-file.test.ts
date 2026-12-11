import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkLogo, LOGO_MAX_BYTES } from "../lib/logo-file.ts";

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
}

/** A PNG's signature and chunks, enough for its header to be read; animated adds an acTL. */
function png(width: number, height: number, { animated = false } = {}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    ...(animated ? [chunk("acTL", Buffer.alloc(8))] : []),
    chunk("IDAT", Buffer.alloc(10)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A JPEG with an APP0 segment and then a baseline start-of-frame. */
function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from("JFIF\0"), ...Array(9).fill(0)]);
  const sof = Buffer.alloc(19);
  sof.set([0xff, 0xc0, 0x00, 0x11, 0x08]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

function riff(body: Buffer): Buffer {
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return Buffer.concat([head, body]);
}

function webpLossy(width: number, height: number): Buffer {
  const body = Buffer.alloc(30);
  body.write("VP8 ", 0, "latin1");
  body.set([0x9d, 0x01, 0x2a], 11);
  body.writeUInt16LE(width, 14);
  body.writeUInt16LE(height, 16);
  return riff(body);
}

function webpLossless(width: number, height: number): Buffer {
  const body = Buffer.alloc(20);
  body.write("VP8L", 0, "latin1");
  body[8] = 0x2f;
  body.writeUInt32LE(((height - 1) << 14) | (width - 1), 9);
  return riff(body);
}

function webpExtended(width: number, height: number, { animated = false } = {}): Buffer {
  const body = Buffer.alloc(18);
  body.write("VP8X", 0, "latin1");
  body.writeUInt32LE(10, 4);
  body[8] = animated ? 0x02 : 0;
  body.writeUIntLE(width - 1, 12, 3);
  body.writeUIntLE(height - 1, 15, 3);
  return riff(body);
}

describe("checkLogo", () => {
  it.each([
    ["PNG", png(400, 120), "image/png"],
    ["JPEG", jpeg(400, 120), "image/jpeg"],
    ["lossy WebP", webpLossy(400, 120), "image/webp"],
    ["lossless WebP", webpLossless(400, 120), "image/webp"],
    ["extended WebP", webpExtended(400, 120), "image/webp"],
  ])("takes a %s, typed and sized by its bytes", (_, bytes, type) => {
    const checked = checkLogo(bytes);
    expect(checked).toEqual({
      ok: true,
      logo: {
        contentType: type,
        bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        width: 400,
        height: 120,
      },
    });
  });

  it("refuses SVG, and anything else that isn't PNG, JPEG or WebP", () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    for (const bytes of [svg, Buffer.from("GIF89a......"), Buffer.from("hello")]) {
      const checked = checkLogo(bytes);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.error).toMatch(/PNG, JPEG or WebP/);
    }
  });

  it("refuses an animated PNG or WebP", () => {
    expect(checkLogo(png(200, 200, { animated: true }))).toEqual({
      ok: false,
      error: "The logo can't be animated.",
    });
    expect(checkLogo(webpExtended(200, 200, { animated: true })).ok).toBe(false);
    // Frames without the flag are still frames.
    const anmf = Buffer.alloc(16);
    anmf.write("ANMF", 0, "latin1");
    anmf.writeUInt32LE(8, 4);
    const framed = webpExtended(200, 200);
    expect(checkLogo(Buffer.concat([framed, anmf])).ok).toBe(false);
  });

  it("refuses a logo too small, too large in pixels, or over 512 KB", () => {
    expect(checkLogo(png(31, 200)).ok).toBe(false);
    expect(checkLogo(png(4097, 200)).ok).toBe(false);
    expect(checkLogo(png(32, 4096)).ok).toBe(true);
    const big = Buffer.concat([png(200, 200), Buffer.alloc(LOGO_MAX_BYTES)]);
    expect(checkLogo(big)).toMatchObject({ ok: false, error: expect.stringMatching(/512 KB/) });
    expect(checkLogo(Buffer.alloc(0)).ok).toBe(false);
  });

  it("refuses truncated or malformed headers without throwing", () => {
    for (const bytes of [
      png(200, 200).subarray(0, 20),
      jpeg(200, 200).subarray(0, 8),
      webpLossy(200, 200).subarray(0, 20),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]),
    ]) {
      expect(() => checkLogo(bytes)).not.toThrow();
      expect(checkLogo(bytes).ok).toBe(false);
    }
  });
});
