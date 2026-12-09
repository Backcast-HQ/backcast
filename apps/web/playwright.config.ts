import { defineConfig, devices } from "@playwright/test";
import { E2E_NOW, STORAGE_STATE } from "./e2e/support.ts";

// Browser checks: accessibility (axe) and screenshots at phone and desktop widths, light and dark.
// Point E2E_BASE_URL at a running app, or let Playwright start `next dev` on port 3417. Either way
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
  projects: [
    { name: "setup", testMatch: /\.setup\.ts$/, use: devices["Desktop Chrome"] },
    {
      name: "phone",
      dependencies: ["setup"],
      testIgnore: CREATE,
      use: { ...devices["Desktop Chrome"], ...signedIn, viewport: PHONE },
    },
    {
      name: "desktop",
      dependencies: ["setup"],
      testIgnore: CREATE,
      use: { ...devices["Desktop Chrome"], ...signedIn, viewport: DESKTOP },
    },
    {
      name: "create-phone",
      dependencies: ["phone", "desktop"],
      testMatch: CREATE,
      use: { ...devices["Desktop Chrome"], ...signedIn, viewport: PHONE },
    },
    {
      name: "create-desktop",
      dependencies: ["phone", "desktop"],
      testMatch: CREATE,
      use: { ...devices["Desktop Chrome"], ...signedIn, viewport: DESKTOP },
    },
  ],
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: {
          command: "pnpm dev --port 3417",
          url: baseURL,
          // In CI, never test some other server that happens to be on the port.
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          // The specs read the demo year, so the app's "today" is pinned inside it (lib/clock.ts).
          env: { BACKCAST_E2E_NOW: process.env.BACKCAST_E2E_NOW ?? E2E_NOW },
        },
      }),
});
