// The frame a host puts around what people outside the team see (ADR 0063: HostServices.frame),
// checked. Everything in it is plain text or a logo the core serves itself; anything the core can't
// use is left out, and a host that fails gives the core's own frame.
import { guardedHttp, type Http } from "@backcast/connectors-sdk/egress";
import {
  askWithin,
  FRAME_TIMEOUT_MS,
  type HostFrame,
  type HostFrameBrand,
  type HostWorkspace,
} from "@backcast/plugin-api";
import { cache } from "react";
import { checkLogo, LOGO_MAX_BYTES, type CheckedLogo } from "./logo-file.ts";
import { hostServices } from "./plugins.ts";

export const FRAME_NAME_MAX = 80;
export const FRAME_FOOTER_MAX = 300;
/** How long a fetched logo is kept, and how long a URL that gave none isn't asked again. */
const LOGO_KEPT_MS = 5 * 60_000;
const NO_LOGO_KEPT_MS = 60_000;
/** Logos kept at once, at most 512 KB each. */
const LOGOS_KEPT = 50;
const LOGO_TIMEOUT_MS = 5_000;

/** A host's frame, ready to draw. */
export interface PageFrame {
  name: string | null;
  footer: string | null;
  poweredBy: boolean;
  /** The logo, which the page's own logo route serves; null leaves the name. */
  logo: CheckedLogo | null;
}

/** One line of plain text, without control, invisible or direction-changing characters, cut to `max`. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = value
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\p{Cf}/gu, "")
    .trim();
  if (line.length <= max) return line || null;
  return line.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

const DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

type Kept = { until: number; logo: Promise<CheckedLogo | null> };
const kept = new Map<string, Kept>();

/** Reads a body up to a logo's size, or null past it. */
async function readBytes(res: Response): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) return null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > LOGO_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/** The network the logo is fetched through: public addresses only, checked as each connects. */
let http: Http | undefined;

async function fetchLogo(url: string, over: Http | undefined): Promise<CheckedLogo | null> {
  const get = over ?? (http ??= guardedHttp());
  const request = new Request(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(LOGO_TIMEOUT_MS),
    headers: { accept: "image/png, image/jpeg, image/webp" },
  });
  const res = await get(request);
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Error(`the logo's address answered ${res.status}`);
  }
  const bytes = await readBytes(res);
  const checked = bytes ? checkLogo(bytes) : null;
  if (!checked?.ok) throw new Error("the logo isn't an image a frame can use");
  return checked.logo;
}

/**
 * The logo at a host's `logoUrl`, or null when it can't be used: only https, never a private
 * address, never a redirect, and checked as an uploaded logo is (ADR 0029). Kept for a few minutes.
 */
export async function frameLogo(
  url: unknown,
  { http: over, now = Date.now }: { http?: Http; now?: () => number } = {},
): Promise<CheckedLogo | null> {
  if (typeof url !== "string") return null;
  const data = url.length <= LOGO_MAX_BYTES * 1.4 ? DATA_URL.exec(url) : null;
  if (data) {
    const checked = checkLogo(Buffer.from(data[1] ?? "", "base64"));
    return checked.ok ? checked.logo : null;
  }
  const parsed = url.length <= 2000 ? URL.parse(url) : null;
  if (parsed?.protocol !== "https:" || parsed.username || parsed.password) return null;
  const key = parsed.href;
  const found = kept.get(key);
  if (found && found.until > now()) return found.logo;
  const entry: Kept = { until: now() + LOGO_KEPT_MS, logo: Promise.resolve(null) };
  entry.logo = fetchLogo(key, over).catch((error: unknown) => {
    // The error's class only: the address may carry a signature.
    console.error("A frame's logo couldn't be had:", error instanceof Error ? error.name : "");
    entry.until = Math.min(entry.until, now() + NO_LOGO_KEPT_MS);
    return null;
  });
  kept.delete(key);
  kept.set(key, entry);
  if (kept.size > LOGOS_KEPT) {
    const oldest = kept.keys().next().value;
    if (oldest !== undefined) kept.delete(oldest);
  }
  return entry.logo;
}

/** The host's frame for a workspace's page, checked, or null for the core's own. */
export async function askFrame(
  workspace: HostWorkspace,
  brand?: HostFrameBrand,
): Promise<PageFrame | null> {
  const service = hostServices().frame;
  if (!service) return null;
  let answer: HostFrame | null;
  try {
    const about = { id: workspace.id, slug: workspace.slug };
    answer = await askWithin("frame", FRAME_TIMEOUT_MS, () =>
      brand ? service(about, { id: brand.id, name: brand.name }) : service(about),
    );
  } catch (error) {
    console.error("The host's frame service failed:", error);
    return null;
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
  return {
    name: text(answer.name, FRAME_NAME_MAX),
    footer: text(answer.footer, FRAME_FOOTER_MAX),
    poweredBy: answer.poweredBy !== false,
    logo: await frameLogo(answer.logoUrl),
  };
}

/** The frame for a workspace as a client sees it, asked once per request. */
export const clientFrame = cache((id: string, slug: string): Promise<PageFrame | null> =>
  askFrame({ id, slug }),
);
