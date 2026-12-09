// Connecting a CSV file by its URL: read its top lines with a saved login so the person can map its
// columns, then save the mapping as the connection's config. Server only: it uses the login.
import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { previewCsv, refuseUrl } from "@backcast/connector-csv";
import { AccessDeniedError, PermanentError, ReauthRequiredError } from "@backcast/connectors-sdk";
import {
  ConnectError,
  connectSource,
  withLogin,
  type ConnectDeps,
  type ProviderSetup,
} from "./connect.ts";
import { PREVIEW_ROWS } from "./sheet-source.ts";
import { checkMapping, mappingColumns, type Mapping, type TablePreview } from "./table-mapping.ts";
import { previewTable, type ReadOptions } from "./table-preview.ts";

export interface CsvRead {
  /** The URL as read, tidied. */
  url: string;
  /** The file's name, from its URL. */
  name: string;
  /** How the file writes dates and numbers, saved with the mapping. */
  options: ReadOptions;
  preview: TablePreview;
}

/** The addresses a host name resolves to; the system resolver unless a test gives its own. */
export type Lookup = (host: string) => Promise<string[]>;

const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true })).map((a) => a.address);

/**
 * Refuses a host whose name resolves to an address that isn't public, which `refuseUrl` can't see
 * from the name. A name that doesn't resolve is left to the fetch to fail. This checks the name
 * once: a name that resolves differently by the time of the fetch needs a guard on the server's
 * egress, for the web process as for the worker.
 */
async function refuseResolved(url: string, lookup: Lookup): Promise<void> {
  const host = new URL(url).hostname;
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return; // an address: refuseUrl checked it
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch {
    return;
  }
  for (const address of addresses) {
    const why = refuseUrl(`https://${address.includes(":") ? `[${address}]` : address}/`);
    if (why) throw new ConnectError(`That link ${why}.`);
  }
}

/**
 * The deps with every request, the link and each redirect, checked by `refuseResolved` before it's
 * fetched. Made with Object.create so the deps' lazy getters (the vault) stay lazy.
 */
function guarded(deps: ConnectDeps, lookup: Lookup): ConnectDeps {
  const http = async (request: Request) => {
    await refuseResolved(request.url, lookup);
    return deps.http(request);
  };
  return Object.create(deps, { http: { value: http } }) as ConnectDeps;
}

/** Reads a file's header and top lines. Errors the person can fix are ConnectErrors. */
export async function readCsv(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
  link: string,
  lookup: Lookup = systemLookup,
): Promise<CsvRead> {
  const why = refuseUrl(link);
  if (why) throw new ConnectError(`That link ${why}.`);
  const url = new URL(link).href;
  let file: Awaited<ReturnType<typeof previewCsv>>;
  try {
    file = await withLogin(guarded(deps, lookup), setup, loginId, (ctx) =>
      previewCsv(ctx, url, { rows: PREVIEW_ROWS }),
    );
  } catch (error) {
    if (error instanceof ReauthRequiredError) {
      throw new ConnectError(
        "The file's server refused this login's Authorization header. Paste a new one, or check the link.",
      );
    }
    if (error instanceof AccessDeniedError) {
      throw new ConnectError(
        / 401$/.test(error.message)
          ? "That file needs a login. Add one with an Authorization header that opens it, or check the link."
          : "The server won't let this login read that file. Check the link.",
      );
    }
    const elsewhere = /^the CSV URL isn't on (.+)$/.exec(
      error instanceof PermanentError ? error.message : "",
    );
    if (elsewhere) {
      throw new ConnectError(
        `This login's header is only ever sent to ${elsewhere[1]}, and that link is elsewhere. Use another login, or paste one for the link's host.`,
      );
    }
    if (error instanceof PermanentError && /^the CSV /.test(error.message)) {
      // The connector's own words: a status, a size, a redirect, a quote that never closes.
      const why = error.message.replace(/^the CSV URL/, "the link").replace(/^the CSV/, "the file");
      throw new ConnectError(`Backcast can't read that file: ${why}.`);
    }
    throw error;
  }
  const preview = previewTable(file.values, file.defaults);
  if (preview.columns.length === 0) {
    throw new ConnectError(
      "The file's first line is empty. It must name the columns, with a date column among them.",
    );
  }
  return { url, name: file.name, options: file.defaults, preview };
}

/** The connection's id for a file: its URL, or, past the column's 200 characters, a hash of it. */
export function csvSourceId(url: string): string {
  if (url.length <= 200) return url;
  return `${url.slice(0, 170)}…${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;
}

/**
 * Reads the file again, checks the mapping against what's there now, and connects it. A mapping
 * made against columns that have since changed is refused, never saved half-right.
 */
export async function connectCsv(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  pick: { link: string; mapping: Mapping; headers: readonly string[] },
  lookup: Lookup = systemLookup,
): Promise<string> {
  // The connector's check fetches the file once more: through the same guard.
  const checked = guarded(deps, lookup);
  const read = await readCsv(checked, setup, loginId, pick.link, lookup);
  const now = read.preview.columns.map((c) => c.header);
  if (now.length !== pick.headers.length || now.some((h, i) => h !== pick.headers[i])) {
    throw new ConnectError("The file's columns changed since you read them. Read them again.");
  }
  const blocking = checkMapping(read.preview, pick.mapping).find((p) => p.blocking);
  if (blocking) throw new ConnectError(blocking.message);
  return connectSource(checked, setup, brandId, loginId, {
    id: csvSourceId(read.url),
    name: Array.from(read.name).slice(0, 200).join(""),
    config: { url: read.url, ...read.options, ...mappingColumns(read.preview, pick.mapping) },
  });
}
