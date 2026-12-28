import { defineConfig, devices } from "@playwright/test";
import { E2E_MAIL_DIR, E2E_NOW, E2E_SMTP_PORT } from "./e2e/support.ts";

// Browser checks for workspace subdomains (BACKCAST_WORKSPACE_DOMAIN), against an app of their own:
// the mode changes every address, so it can't share the main checks' server. The app needs a
// database of its own too, empty at first: the spec signs up its first account.
//
// Workspaces live under backcast.test. Chromium maps every *.backcast.test name to this machine
// (--host-resolver-rules below), so no DNS is involved; Node-side requests can't resolve those
// names, so the spec drives everything through the browser. Point E2E_BASE_URL at a running app's
// shared host (http://app.backcast.test:<port>), or let Playwright start `next dev` on 3418.
const PORT = Number(process.env.E2E_SUBDOMAIN_PORT ?? 3418);
export const E2E_DOMAIN = "backcast.test";
/** A custom domain (ADR 0063) of the workspace with this id, which custom-host.spec.ts makes. */
export const E2E_CUSTOM = {
  host: "reports.agency.test",
  workspaceId: "c0570000-0000-4000-8000-000000000001",
} as const;
const baseURL = process.env.E2E_BASE_URL ?? `http://app.${E2E_DOMAIN}:${PORT}`;
const channel = process.env.E2E_CHANNEL ?? "chrome";
// Google's token endpoint during sign-in, answered for the codes the spec sends back (see the file).
// An app started by hand for E2E_BASE_URL needs the same NODE_OPTIONS.
const FAKE_GOOGLE = new URL("./e2e/fake-google-sign-in.mjs", import.meta.url).href;
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 900 };

export default defineConfig({
  testDir: "./e2e-subdomains",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 45_000 },
  reporter: "list",
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    channel,
    contextOptions: { reducedMotion: "reduce" },
    launchOptions: {
      args: [`--host-resolver-rules=MAP *.${E2E_DOMAIN} 127.0.0.1, MAP *.agency.test 127.0.0.1`],
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "subdomains-desktop", use: { ...devices["Desktop Chrome"], viewport: DESKTOP } },
    {
      name: "subdomains-phone",
      dependencies: ["subdomains-desktop"],
      use: { ...devices["Desktop Chrome"], viewport: PHONE },
    },
  ],
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: [
          {
            command: `pnpm dev --port ${PORT}`,
            // Hosts outside the domain are served as the shared host, so Node can check this one.
            url: `http://localhost:${PORT}/api/health`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
            env: {
              BACKCAST_WORKSPACE_DOMAIN: E2E_DOMAIN,
              BACKCAST_BASE_URL: baseURL,
              BACKCAST_E2E_NOW: process.env.BACKCAST_E2E_NOW ?? E2E_NOW,
              // The stand-in host (lib/e2e-plugins.ts): its custom domain, and its frame.
              BACKCAST_E2E_HOST_LINKS: "on",
              BACKCAST_E2E_CUSTOM_HOSTS: `${E2E_CUSTOM.host}=${E2E_CUSTOM.workspaceId}`,
              BACKCAST_SMTP_URL: `smtp://e2e:e2e@127.0.0.1:${E2E_SMTP_PORT}`,
              BACKCAST_EMAIL_FROM: "Backcast <backcast@e2e.test>",
              BACKCAST_MASTER_KEY:
                process.env.BACKCAST_MASTER_KEY ??
                "7bde91e6c5f2738bd2e3755cd9b4c61fac892e07f931ddf1b4fe0626a064a7c0",
              NODE_OPTIONS: `--import ${FAKE_GOOGLE}`,
            },
          },
          {
            command: "node e2e/mail-catcher.mjs",
            port: E2E_SMTP_PORT,
            reuseExistingServer: !process.env.CI,
            env: { E2E_MAIL_DIR, E2E_SMTP_PORT: String(E2E_SMTP_PORT) },
          },
        ],
      }),
});
