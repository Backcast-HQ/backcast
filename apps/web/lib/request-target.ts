// One answer to "which host is this request for" (ADR 0063): its Host header's. A request line can
// name a host too (GET http://other.example/ HTTP/1.1), and Next puts whatever a request line holds
// after its own address to make the URL the proxy sees. Next turns away such a line before the proxy
// runs, since it has "//" in it; this holds whether or not it goes on doing that. A rewrite to the
// URL's host, were it someone else's, would have the server fetch a page from there.
//
// No server-only import: proxy.ts reads this.
type Env = Readonly<Record<string, string | undefined>>;

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"];

const nameOf = (host: string | null) => URL.parse(`http://${host ?? ""}`)?.hostname ?? null;

/**
 * Whether the URL a request came as is this server's own, or the Host header's: false when its
 * request line named another host. The server's own is what Next records as it starts; if it ever
 * doesn't, there's nothing to compare with and this says true.
 */
export function targetAgrees(url: URL, host: string | null, env: Env = process.env): boolean {
  const own = URL.parse(env.__NEXT_PRIVATE_ORIGIN ?? "")?.hostname;
  if (!own) return true;
  return [own, nameOf(host), nameOf(env.HOSTNAME ?? null), ...LOOPBACK].includes(url.hostname);
}
