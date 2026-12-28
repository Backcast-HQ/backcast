import { defineConfig } from "@playwright/test";
import subdomains, { E2E_CUSTOM } from "./playwright.subdomains.config.ts";

// Browser checks for sign-in through a workspace's identity provider (ADR 0064), against an app of
// their own: with a host that offers it, everyone's sign-in asks for an address first. Workspace
// subdomains and a custom domain are on, as in playwright.subdomains.config.ts, whose database this
// can share. The provider is a server of the spec's own.
const PORT = Number(process.env.E2E_SSO_PORT ?? 3419);
export const E2E_SSO = {
  domain: "customer.test",
  providerId: "550c0000-0000-4000-8000-000000000001",
  workspaceId: E2E_CUSTOM.workspaceId,
} as const;
const baseURL = `http://app.backcast.test:${PORT}`;
const [app, mail] = [subdomains.webServer].flat();
if (!app || !mail) throw new Error("the sign-in checks start their own app: unset E2E_BASE_URL");

export default defineConfig({
  ...subdomains,
  testDir: "./e2e-sso",
  use: {
    ...subdomains.use,
    baseURL,
    // The spec's own provider, on this machine with a certificate it made.
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: [
        `--host-resolver-rules=${["backcast.test", "agency.test", "customer.test"]
          .map((name) => `MAP *.${name} 127.0.0.1`)
          .join(", ")}`,
      ],
    },
  },
  webServer: [
    {
      ...app,
      command: `pnpm dev --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      env: {
        ...app.env,
        BACKCAST_BASE_URL: baseURL,
        BACKCAST_E2E_SSO: `${E2E_SSO.domain}=${E2E_SSO.providerId}=${E2E_SSO.workspaceId}`,
      },
    },
    mail,
  ],
});
