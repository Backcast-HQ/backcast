import { test as teardown } from "@playwright/test";
import { removeDocsFixtures } from "./docs-fixtures.ts";
import { clearDemoAiSettings } from "./fixtures.ts";

// After the docs screenshots: the demo as the other specs expect it.
teardown("put the demo back after the docs screenshots", async () => {
  await removeDocsFixtures();
  await clearDemoAiSettings();
});
