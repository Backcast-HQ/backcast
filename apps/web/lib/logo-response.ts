import type { BrandLogo } from "@backcast/db";

/**
 * Headers every logo answer carries (ADR 0029): the type the bytes showed, never sniffed again, no
 * script or loads if it's opened as a page, and no embedding by another site.
 */
const SAFE = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "cross-origin-resource-policy": "same-origin",
};

/**
 * A brand's logo. `immutable` for the team's URL, which carries the hash, so a new logo is a new
 * URL; otherwise never stored, so a revoked share link stops showing it at once.
 */
export function logoResponse(logo: BrandLogo, cache: "immutable" | "none"): Response {
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      ...SAFE,
      "content-type": logo.contentType,
      "content-length": String(logo.bytes.length),
      "content-disposition": "inline",
      "cache-control":
        cache === "immutable" ? "private, max-age=31536000, immutable" : "private, no-store",
    },
  });
}

/** No logo here, or no access to one: the same answer, never cached. */
export function noLogo(): Response {
  return new Response("Not found.", {
    status: 404,
    headers: { ...SAFE, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
