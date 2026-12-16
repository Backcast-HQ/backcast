import { defineConfig, devices } from "@playwright/test";
import { E2E_MAIL_DIR, E2E_NOW, E2E_SMTP_PORT, STORAGE_STATE } from "./e2e/support.ts";

// Browser checks: accessibility (axe) and screenshots at phone and desktop widths, light and dark.
// Point E2E_BASE_URL at a running app, or let Playwright start `next dev` on port 3417 and a mail
// catcher (e2e/mail-catcher.mjs) beside it. A running app must send its email to a catcher too:
// run `node e2e/mail-catcher.mjs` and start the app with BACKCAST_SMTP_URL=smtp://e2e:e2e@127.0.0.1:2525
// and BACKCAST_EMAIL_FROM set, or the invitation spec fails, and with BACKCAST_E2E_FAKE_GOOGLE=on
// under `next dev`, or the sheet spec fails. Either way
// the app needs a database of its own (see docs/ui.md): the setup step signs up its first account.
// Uses the installed Google Chrome, so no browser download is needed; E2E_CHANNEL changes it (CI
// sets "chromium", Playwright's own build). A failed test keeps its trace and a screenshot in
// test-results/, which CI uploads.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3417";
const channel = process.env.E2E_CHANNEL ?? "chrome";
const signedIn = { storageState: STORAGE_STATE };
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 900 };
const CREATE = /create\.spec\.ts$/;
// The update notice's row is the whole install's, so its spec runs after all the others.
const UPDATES = /update-notice\.spec\.ts$/;
// Email verification changes sign-up for the whole app, so its spec runs on its own, against an app
// started with BACKCAST_EMAIL_VERIFICATION=on: E2E_EMAIL_VERIFICATION=on runs only that spec, and
// starts `next dev` with the setting. Without it, every other spec runs and that one doesn't.
const VERIFY = /verification\.spec\.ts$/;
const verifying = process.env.E2E_EMAIL_VERIFICATION === "on";
// The docs site's screenshots run only with their own config (playwright.docs.config.ts).
const DOCS = /docs-screenshots\./;
// CI shards phone and desktop across jobs and runs the create and update specs in a job of their
// own, each on a database of its own, so E2E_SPLIT=on starts the create specs straight after setup
// rather than after phone and desktop. Run them with --project create-* --project updates-*.
const afterOthers = process.env.E2E_SPLIT === "on" ? ["setup"] : ["phone", "desktop"];
const signedOut = { storageState: { cookies: [], origins: [] } };
const FAKE_META = new URL("./e2e/fake-meta.mjs", import.meta.url).href;
const FAKE_TIKTOK = new URL("./e2e/fake-tiktok.mjs", import.meta.url).href;
const FAKE_LINKEDIN = new URL("./e2e/fake-linkedin.mjs", import.meta.url).href;
const FAKE_CHOOZLE = new URL("./e2e/fake-choozle.mjs", import.meta.url).href;
const FAKE_MERCHANT = new URL("./e2e/fake-merchant.mjs", import.meta.url).href;
const FAKE_HUBSPOT = new URL("./e2e/fake-hubspot.mjs", import.meta.url).href;
const FAKE_YOUTUBE = new URL("./e2e/fake-youtube.mjs", import.meta.url).href;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // `next dev` compiles each page on its first visit, which can take a while. Assertions wait
  // for that too: a link to a page nobody has opened yet can take longer than 5 seconds to land.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    channel,
    // No transitions, so axe never samples a color halfway through one.
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // The create specs give the e2e user more workspaces than the demo, which the others expect to
  // be alone, so they run last, in projects of their own.
  projects: verifying
    ? [
        {
          name: "verify-phone",
          testMatch: VERIFY,
          use: { ...devices["Desktop Chrome"], ...signedOut, viewport: PHONE },
        },
        {
          name: "verify-desktop",
          testMatch: VERIFY,
          use: { ...devices["Desktop Chrome"], ...signedOut, viewport: DESKTOP },
        },
      ]
    : [
        { name: "setup", testMatch: /\.setup\.ts$/, use: devices["Desktop Chrome"] },
        {
          name: "phone",
          dependencies: ["setup"],
          testIgnore: [CREATE, UPDATES, VERIFY, DOCS],
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: PHONE },
        },
        {
          name: "desktop",
          dependencies: ["setup"],
          testIgnore: [CREATE, UPDATES, VERIFY, DOCS],
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: DESKTOP },
        },
        {
          name: "create-phone",
          dependencies: afterOthers,
          testMatch: CREATE,
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: PHONE },
        },
        {
          name: "create-desktop",
          dependencies: afterOthers,
          testMatch: CREATE,
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: DESKTOP },
        },
        {
          name: "updates-phone",
          dependencies: ["create-phone", "create-desktop"],
          testMatch: UPDATES,
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: PHONE },
        },
        {
          name: "updates-desktop",
          dependencies: ["create-phone", "create-desktop"],
          testMatch: UPDATES,
          use: { ...devices["Desktop Chrome"], ...signedIn, viewport: DESKTOP },
        },
      ],
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: [
          {
            command: "pnpm dev --port 3417",
            url: baseURL,
            // In CI, never test some other server that happens to be on the port.
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
            env: {
              // The specs read the demo year, so the app's "today" is pinned inside it (lib/clock.ts).
              BACKCAST_E2E_NOW: process.env.BACKCAST_E2E_NOW ?? E2E_NOW,
              // The version the update notice compares with (e2e/update-notice.spec.ts).
              BACKCAST_E2E_VERSION: "0.1.0",
              // Email goes to the catcher below, which keeps each message for the specs to read.
              BACKCAST_SMTP_URL: `smtp://e2e:e2e@127.0.0.1:${E2E_SMTP_PORT}`,
              BACKCAST_EMAIL_FROM: "Backcast <backcast@e2e.test>",
              // Google's token, userinfo and Sheets endpoints answered by lib/e2e-google.ts, so the
              // sheet spec runs the wizard to the end. Ignored outside `next dev`.
              BACKCAST_E2E_FAKE_GOOGLE: "on",
              // A stand-in host that adds menu links in "e2e-hostlinks-" workspaces only
              // (lib/e2e-plugins.ts), for e2e/host-links.create.spec.ts. Ignored outside `next dev`.
              BACKCAST_E2E_HOST_LINKS: "on",
              // Report data kept 25 months (ADR 0025): the demo year is inside it, and the retention
              // spec opens a month before it.
              BACKCAST_WH_RETENTION_MONTHS: "25",
              // Metrics by source and blends (ADR 0042), still behind their flag: on here so the
              // Fields page's Blends section (e2e/blends.spec.ts) is there to check. Bare keys
              // answer as before, with a `source_required` warning no page shows.
              BACKCAST_SOURCED_METRICS: "on",
              // Custom metrics (ADR 0044), behind their own flag: on so the Fields page's Custom
              // metrics section and builder (e2e/custom-metrics.spec.ts) are there to check.
              BACKCAST_CUSTOM_METRICS: "on",
              // Every source's own fields (ADR 0044), behind their own flag: on so the Fields page's
              // From your sources section (e2e/source-fields.spec.ts) is there to check.
              BACKCAST_SOURCE_FIELDS: "on",
              // A test-only master key, so the Apps specs can seal their fake secrets.
              BACKCAST_MASTER_KEY:
                process.env.BACKCAST_MASTER_KEY ?? "ZTJlLW9ubHktbWFzdGVyLWtleS1ub3QtcmVhbC0wMDA=",
              // Stand-ins for Meta's Graph API, TikTok's Business API, LinkedIn's Marketing API,
              // Choozle's Reporting API, Google's Merchant API, HubSpot's API and the YouTube APIs
              // that answer only their own fake logins, so the connect specs can list and pick
              // accounts. A running app needs the same flags.
              NODE_OPTIONS: [
                FAKE_META,
                FAKE_TIKTOK,
                FAKE_LINKEDIN,
                FAKE_CHOOZLE,
                FAKE_MERCHANT,
                FAKE_HUBSPOT,
                FAKE_YOUTUBE,
              ]
                .map((f) => `--import ${f}`)
                .join(" "),
              ...(verifying ? { BACKCAST_EMAIL_VERIFICATION: "on" } : {}),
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
