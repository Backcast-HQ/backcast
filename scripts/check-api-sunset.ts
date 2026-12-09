// Warns in CI when a platform API version a connector supports is retired within 90 days.
// Each connector package exports its definition as `connector` from src/index.ts.
import { readdirSync } from "node:fs";
import { apiSunsetWarnings, type ConnectorDefinition } from "@backcast/connectors-sdk";

const root = new URL("../packages/connectors/", import.meta.url);
const connectors: ConnectorDefinition[] = [];
for (const dir of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  const mod: { connector?: ConnectorDefinition } = await import(
    new URL(`${dir.name}/src/index.ts`, root).href
  );
  if (mod.connector) connectors.push(mod.connector);
}

const today = new Date().toISOString().slice(0, 10);
const warnings = apiSunsetWarnings(connectors, today);
console.log(`Checked ${connectors.length} connector API versions.`);
for (const w of warnings) {
  const when =
    w.daysLeft < 0 ? `was retired ${-w.daysLeft} days ago` : `is retired in ${w.daysLeft} days`;
  console.log(
    `::warning title=API sunset::${w.connector} supports ${w.version}, which ${when} (${w.sunsetsOn}). Move connections off it.`,
  );
}
