// The plugins this build runs with. The core ships none, so a self-hosted install runs on its own
// defaults. A host deployment leaves this package out of its workspace and provides its own
// `@backcast/plugins` exporting the same `plugins` list: this is the only file it replaces, and
// nothing else in the core imports a concrete plugin.
import type { BackcastPlugin } from "@backcast/plugin-api";

export const plugins: BackcastPlugin[] = [];
