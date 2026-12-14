import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";
import { DOCS_THEMES, DOCS_VIEWPORTS, DOCS_WIDTHS } from "./e2e/docs-shots.ts";
import { STORAGE_STATE } from "./e2e/support.ts";

// The docs site's screenshots (e2e/docs-screenshots.spec.ts), apart from the PR browser checks:
// `pnpm --filter @backcast/web e2e:docs`. The same app, database and sign-in as playwright.config.ts
// (whose projects leave the spec out), then a project per width and theme, written into
// apps/docs/public/screenshots. The theme is the browser's: the app follows it when no choice is
// saved. A prepare step adds what the pictures show beyond the demo; a teardown takes it out.
export default defineConfig({
  ...base,
  // The four projects only read, but for the assistant, which takes turns at the AI settings.
  workers: 4,
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts$/, use: devices["Desktop Chrome"] },
    {
      name: "docs-prepare",
      dependencies: ["setup"],
      testMatch: /docs-screenshots\.prepare\.ts$/,
      teardown: "docs-teardown",
      use: { ...devices["Desktop Chrome"], storageState: STORAGE_STATE },
    },
    { name: "docs-teardown", testMatch: /docs-screenshots\.teardown\.ts$/ },
    ...DOCS_WIDTHS.flatMap((width) =>
      DOCS_THEMES.map((theme) => ({
        name: `docs-${width}-${theme}`,
        dependencies: ["docs-prepare"],
        testMatch: /docs-screenshots\.spec\.ts$/,
        use: {
          ...devices["Desktop Chrome"],
          storageState: STORAGE_STATE,
          viewport: DOCS_VIEWPORTS[width],
          colorScheme: theme,
          // Times on the page read the same wherever the pictures are taken.
          locale: "en-US",
          timezoneId: "America/New_York",
        },
      })),
    ),
  ],
});
