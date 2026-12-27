// Device cookies for the failed sign-in limit. A browser where an account has signed in before gets
// a cookie that only that account's successful sign-in can make (an HMAC with the auth secret, bound
// to the email), and its failed sign-ins count apart from everyone else's. So someone guessing at an
// account, whose attempts count against the account alone when the app can't see client addresses
// (no BACKCAST_TRUSTED_PROXY_HOPS), can lock out only browsers that never signed in as it, never the
// owner's. Next gives server actions no socket address, and X-Forwarded-For can't be trusted
// without a proxy that sets it, so this is what tells the owner apart there.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { secureCookie } from "./operate-as-cookie.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** How long a device cookie lasts: a year, renewed at each successful sign-in. */
export const DEVICE_COOKIE_SECONDS = 60 * 60 * 24 * 365;

const ID = /^[A-Za-z0-9_-]{22}$/;

function mac(secret: string, ...parts: string[]): string {
  return createHmac("sha256", secret)
    .update(["backcast sign-in device", ...parts].join("\0"))
    .digest("base64url");
}

/**
 * The cookie for this account on this browser, one per account so several can sign in on one
 * browser. Named by an HMAC of the email, so the name doesn't say whose it is. Over https it has the
 * __Host- prefix, so no other subdomain can set it.
 */
export function deviceCookieName(email: string, secret: string, env: Env = process.env): string {
  const tag = mac(secret, "name", email).slice(0, 16);
  return `${secureCookie(env) ? "__Host-" : ""}backcast-device-${tag}`;
}

/** A new device cookie's value for this account: a random id and its HMAC. */
export function newDeviceToken(email: string, secret: string): string {
  const id = randomBytes(16).toString("base64url");
  return `${id}.${mac(secret, "token", email, id)}`;
}

/** The device's id when `token` is one this install made for this email, null otherwise. */
export function deviceId(token: string | undefined, email: string, secret: string): string | null {
  if (!token) return null;
  const [id, sig, ...rest] = token.split(".");
  if (!id || !sig || rest.length > 0 || !ID.test(id)) return null;
  const want = Buffer.from(mac(secret, "token", email, id));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

/**
 * Which count a failed sign-in goes against: this browser's own, when the account has signed in on
 * it before; otherwise the client's address with the account, when a trusted proxy gives one; and
 * otherwise the account alone, shared by every browser that never signed in as it.
 */
export function failedSignInKey(
  email: string,
  { device, client }: { device: string | null; client: string | null },
): string {
  if (device) return `${email} device ${device}`;
  if (client) return `${email} ${client}`;
  return email;
}
