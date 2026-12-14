// Writes the metric reference, apps/docs/content/docs/metrics, from the catalog, formatted as the
// repo's Prettier would. Run `pnpm metric-docs` after changing the catalog, its bindings or a
// connector's mappings; test/reference.test.ts fails until you do.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { format, resolveConfig } from "prettier";
import { metricPages, type ConnectorDoc } from "../src/reference.ts";

export const METRICS_DIR = fileURLToPath(
  new URL("../../../apps/docs/content/docs/metrics/", import.meta.url),
);
const CONNECTORS = new URL("../../connectors/", import.meta.url);
const CONNECTOR_DOCS = new URL("../../../apps/docs/content/docs/connectors/", import.meta.url);

/** Each connector's name, from its definition, and its docs page, the one titled with that name. */
async function connectorDocs(): Promise<(provider: string) => ConnectorDoc> {
  const pages = readdirSync(CONNECTOR_DOCS).filter((f) => f.endsWith(".mdx"));
  const titled = new Map(
    pages.map((f) => {
      const title = /^title: (.+)$/m.exec(readFileSync(new URL(f, CONNECTOR_DOCS), "utf8"));
      return [title?.[1], f];
    }),
  );
  const docs = new Map<string, ConnectorDoc>();
  for (const dir of readdirSync(CONNECTORS, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const mod: { connector?: { id: string; name: string } } = await import(
      new URL(`${dir.name}/src/index.ts`, CONNECTORS).href
    );
    if (!mod.connector) continue;
    const page = titled.get(mod.connector.name);
    if (!page) throw new Error(`no docs page titled ${mod.connector.name} in docs/connectors`);
    docs.set(mod.connector.id, { name: mod.connector.name, href: `../connectors/${page}` });
  }
  return (provider) => {
    const doc = docs.get(provider);
    if (!doc) throw new Error(`no connector named ${provider}`);
    return doc;
  };
}

/** The reference's files, by name, as `pnpm metric-docs` writes them. */
export async function renderMetricDocs(): Promise<Map<string, string>> {
  const pages = metricPages(await connectorDocs());
  const out = new Map<string, string>();
  for (const [name, text] of pages) {
    const filepath = `${METRICS_DIR}${name}`;
    const options = (await resolveConfig(filepath)) ?? {};
    out.set(name, await format(text, { ...options, filepath }));
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const pages = await renderMetricDocs();
  rmSync(METRICS_DIR, { recursive: true, force: true });
  mkdirSync(METRICS_DIR, { recursive: true });
  for (const [name, text] of pages) writeFileSync(`${METRICS_DIR}${name}`, text);
  console.log(`wrote ${pages.size} files to ${METRICS_DIR}`);
}
