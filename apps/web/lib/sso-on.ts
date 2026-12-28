// Whether a host's plugin offers sign-in through identity providers (ADR 0064). Without one, none of
// its addresses exist, and nothing looks for its sessions. No server-only import: proxy.ts reads
// this. On globalThis, as the custom domains are (lib/custom-host.ts), set at startup.
const KEY = Symbol.for("backcast.sso");
const shared = globalThis as { [KEY]?: boolean };

export const ssoOn = (): boolean => shared[KEY] === true;

export function setSsoOn(on: boolean): void {
  shared[KEY] = on;
}
