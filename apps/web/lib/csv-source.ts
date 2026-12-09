// Connecting a CSV file by its URL: read its top lines with a saved login so the person can map its
// columns, then save the mapping as the connection's config. Server only: it uses the login.
import { createHash } from "node:crypto";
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

/**
 * Reads a file's header and top lines. Errors the person can fix are ConnectErrors. Every request,
 * here as in the worker's syncs, goes through the connector's guarded fetch, which checks the
 * address each connection is made to.
 */
export async function readCsv(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
  link: string,
): Promise<CsvRead> {
  const why = refuseUrl(link);
  if (why) throw new ConnectError(`That link ${why}.`);
  const url = new URL(link).href;
  let file: Awaited<ReturnType<typeof previewCsv>>;
  try {
    file = await withLogin(deps, setup, loginId, (ctx) =>
      previewCsv(ctx, url, { rows: PREVIEW_ROWS }),
    );
  } catch (error) {
    throw fileError(error);
  }
  const preview = previewTable(file.values, file.defaults);
  if (preview.columns.length === 0) {
    throw new ConnectError(
      "The file's first line is empty. It must name the columns, with a date column among them.",
    );
  }
  return { url, name: file.name, options: file.defaults, preview };
}

/** A failed read of the file in words the person can act on, or the error itself. */
function fileError(error: unknown): unknown {
  if (error instanceof ReauthRequiredError) {
    return new ConnectError(
      "The file's server refused this login's Authorization header. Paste a new one, or check the link.",
    );
  }
  if (error instanceof AccessDeniedError) {
    return new ConnectError(
      / 401$/.test(error.message)
        ? "That file needs a login. Add one with an Authorization header that opens it, or check the link."
        : "The server won't let this login read that file. Check the link.",
    );
  }
  if (!(error instanceof PermanentError)) return error;
  const elsewhere = /^the CSV URL isn't on (.+)$/.exec(error.message);
  if (elsewhere) {
    return new ConnectError(
      `This login's header is only ever sent to ${elsewhere[1]}, and that link is elsewhere. Use another login, or paste one for the link's host.`,
    );
  }
  // The link, or a redirect, led somewhere private: refused before anything was sent there.
  const inner = /^the CSV URL (names .+)$/.exec(error.message);
  if (inner) return new ConnectError(`That link ${inner[1]}.`);
  if (/^the CSV /.test(error.message)) {
    // The connector's own words: a status, a size, a redirect, a quote that never closes.
    const why = error.message.replace(/^the CSV URL/, "the link").replace(/^the CSV/, "the file");
    return new ConnectError(`Backcast can't read that file: ${why}.`);
  }
  return error;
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
): Promise<string> {
  const read = await readCsv(deps, setup, loginId, pick.link);
  const now = read.preview.columns.map((c) => c.header);
  if (now.length !== pick.headers.length || now.some((h, i) => h !== pick.headers[i])) {
    throw new ConnectError("The file's columns changed since you read them. Read them again.");
  }
  const blocking = checkMapping(read.preview, pick.mapping).find((p) => p.blocking);
  if (blocking) throw new ConnectError(blocking.message);
  // The connector's check reads the file once more, through the same guarded fetch.
  try {
    return await connectSource(deps, setup, brandId, loginId, {
      id: csvSourceId(read.url),
      name: Array.from(read.name).slice(0, 200).join(""),
      config: { url: read.url, ...read.options, ...mappingColumns(read.preview, pick.mapping) },
    });
  } catch (error) {
    throw fileError(error);
  }
}
