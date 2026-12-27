// The security headers every app response carries. The fixed ones are set in next.config.ts, on
// every path, Next's own files included; the Content-Security-Policy carries a fresh nonce for each
// request, so proxy.ts sets it, and Next reads the nonce back from it to mark its own scripts.

/** Headers that never change: no framing, no sniffing, a trimmed referrer, no device features. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  // Old browsers' half of frame-ancestors 'none'.
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  // Pages that need less (share links, operate-as links) set a stricter one in proxy.ts.
  "referrer-policy": "strict-origin-when-cross-origin",
  // Nothing in Backcast uses these. Only features browsers recognize, so none logs a warning.
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), browsing-topics=()",
};

/**
 * Where a form's navigation may end up besides this app. Connecting a platform and signing in with
 * Google or Microsoft start with a form whose answer is a redirect to the platform's consent page,
 * and browsers hold that redirect to form-action too. Every authorize URL in lib/oauth.ts and
 * @backcast/auth must be covered here (test/security-headers.test.ts checks).
 */
export const FORM_TARGETS: readonly string[] = [
  "https://accounts.google.com",
  "https://login.microsoftonline.com",
  "https://www.facebook.com",
  "https://business-api.tiktok.com",
  "https://www.tiktok.com",
  "https://www.linkedin.com",
  "https://www.pinterest.com",
  "https://accounts.snapchat.com",
  "https://www.reddit.com",
  "https://www.amazon.com",
  "https://eu.account.amazon.com",
  "https://apac.account.amazon.com",
  "https://consent.criteo.com",
  "https://services.adroll.com",
  "https://www.klaviyo.com",
  // A Shopify install goes to the shop's own admin.
  "https://*.myshopify.com",
];

export interface PolicyOptions {
  /** This request's nonce, base64. */
  nonce: string;
  /** `next dev`, where React needs eval for its debugging stacks. */
  dev: boolean;
  /** The app's public address is https: ask the browser to upgrade any http load. */
  https: boolean;
  /**
   * With workspace subdomains, the shared host's origin. A workspace's host sends connecting a
   * platform (and other forms whose work is the shared host's) on to it with a redirect, which
   * form-action holds too, and 'self' is only the workspace's own host.
   */
  sharedOrigin?: string | undefined;
}

/**
 * The Content-Security-Policy for one response. Scripts run only with this request's nonce (Next
 * puts it on its own scripts, the root layout on the theme script), and what they load. Styles
 * allow inline: React writes style attributes, and the brand theme and the UI libraries add
 * <style> elements, none of which can carry a nonce. A style can't run code.
 */
export function contentSecurityPolicy({ nonce, dev, https, sharedOrigin }: PolicyOptions): string {
  const script = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(dev ? ["'unsafe-eval'"] : []),
  ];
  const directives = [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' ${[...(sharedOrigin ? [sharedOrigin] : []), ...FORM_TARGETS].join(" ")}`,
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}

/** A fresh nonce: 128 random bits, base64. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The request header the nonce is passed to the page on, for scripts Next doesn't render. */
export const NONCE_HEADER = "x-nonce";
