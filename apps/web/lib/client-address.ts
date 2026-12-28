/**
 * The client's address, from X-Forwarded-For, when the operator says how many proxies stand in
 * front of the app (BACKCAST_TRUSTED_PROXY_HOPS). Each proxy appends the address it saw, so with
 * `hops` proxies the client is the entry `hops` places from the end; anything before it was sent
 * by the client and can't be trusted. With no hops set (the app reachable directly) the header is
 * ignored, and with fewer entries than hops the request didn't come through them: null both ways.
 */
export function clientAddress(forwardedFor: string | null, hops: number): string | null {
  if (!forwardedFor || !Number.isInteger(hops) || hops < 1) return null;
  const entries = forwardedFor.split(",").map((entry) => entry.trim());
  if (entries.length < hops) return null;
  return entries[entries.length - hops] || null;
}

/** BACKCAST_TRUSTED_PROXY_HOPS as a number; 0 (trust no proxy) when unset or not a whole number. */
export function trustedProxyHops(value = process.env.BACKCAST_TRUSTED_PROXY_HOPS): number {
  const hops = Number(value);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

/** Who a request is from, for the audit log: only the address a trusted proxy gives. */
export function clientOf(request: Request): { ip: string | null; userAgent: string | null } {
  return {
    ip: clientAddress(request.headers.get("x-forwarded-for"), trustedProxyHops()),
    userAgent: request.headers.get("user-agent"),
  };
}
