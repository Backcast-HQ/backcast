// Writes docs/openapi.json from the Zod schemas, formatted as the repo's Prettier would. Run
// `pnpm openapi` after changing them.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { openApiDocument } from "../src/openapi.ts";

const out = fileURLToPath(new URL("../../../docs/openapi.json", import.meta.url));
const options = (await resolveConfig(out)) ?? {};
writeFileSync(out, await format(JSON.stringify(openApiDocument()), { ...options, filepath: out }));
console.log(`wrote ${out}`);
