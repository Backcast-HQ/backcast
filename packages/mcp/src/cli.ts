#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// backcast-mcp: serves the bridge over stdio. Configured by BACKCAST_URL and BACKCAST_API_KEY.
// stdout carries MCP messages only, so everything for a person goes to stderr, never the key.
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { bridgeServer, connectRemote, readConfig } from "./bridge.ts";

const read = readConfig(process.env);
if (!read.ok) {
  process.stderr.write(`backcast-mcp: ${read.error}\n`);
  process.exit(1);
}

let remote;
try {
  remote = await connectRemote(read.config);
} catch (error) {
  const why = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `backcast-mcp: couldn't connect to ${read.config.url.origin}: ${why.replaceAll(read.config.apiKey, "<key>")}\n` +
      "Check BACKCAST_URL, and that BACKCAST_API_KEY is a live key.\n",
  );
  process.exit(1);
}

const connected = remote;
serveStdio(() => bridgeServer(connected), {
  onerror: (error) => process.stderr.write(`backcast-mcp: ${error.message}\n`),
});
