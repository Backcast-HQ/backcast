// Connecting a Google Sheets tab: read its top rows with a saved login so the person can map its
// columns, then save the mapping as the connection's config. Server only: it uses the login.
import { parseSpreadsheetId, previewSheet, tabRange } from "@backcast/connector-sheets";
import { AccessDeniedError, PermanentError } from "@backcast/connectors-sdk";
import {
  ConnectError,
  connectSource,
  withLogin,
  type ConnectDeps,
  type ProviderSetup,
} from "./connect.ts";
import { checkMapping, mappingColumns, type Mapping, type TablePreview } from "./table-mapping.ts";
import { previewTable } from "./table-preview.ts";

/** How many rows under the header the wizard reads to sample and check columns. */
export const PREVIEW_ROWS = 50;

export interface SheetRead {
  spreadsheetId: string;
  title: string;
  tabs: string[];
  tab: string;
  preview: TablePreview;
}

/** Reads a tab's header and top rows. Errors the person can fix are ConnectErrors. */
export async function readSheet(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
  link: string,
  tab: string | undefined,
): Promise<SheetRead> {
  const spreadsheetId = parseSpreadsheetId(link);
  if (!spreadsheetId) {
    throw new ConnectError(
      /\/spreadsheets\/d\/e\//.test(link)
        ? "That's a published-to-the-web link. Copy the link from the sheet's address bar instead."
        : "That isn't a Google Sheets link. Copy it from the sheet's address bar.",
    );
  }
  let sheet: Awaited<ReturnType<typeof previewSheet>>;
  try {
    sheet = await withLogin(deps, setup, loginId, (ctx) =>
      previewSheet(ctx as Parameters<typeof previewSheet>[0], spreadsheetId, {
        tab,
        rows: PREVIEW_ROWS,
      }),
    );
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      throw new ConnectError(
        "This Google login can't open that spreadsheet. Share it with the account you signed in with, or check the link.",
      );
    }
    if (error instanceof PermanentError && /no such tab/.test(error.message)) {
      throw new ConnectError("That tab isn't in the spreadsheet any more. Read the columns again.");
    }
    if (error instanceof PermanentError && /no tabs/.test(error.message)) {
      throw new ConnectError("That spreadsheet has no tabs to read.");
    }
    throw error;
  }
  const preview = previewTable(sheet.values, sheet.defaults);
  if (preview.columns.length === 0) {
    throw new ConnectError(
      `The first row of ${sheet.tab} is empty. Row 1 must name the columns, with a date column among them.`,
    );
  }
  return {
    spreadsheetId: sheet.spreadsheetId,
    title: sheet.title,
    tabs: sheet.tabs,
    tab: sheet.tab,
    preview,
  };
}

/** The connection's id for a tab: each tab of a spreadsheet is its own connection. */
export function sheetSourceId(spreadsheetId: string, tab: string): string {
  return `${spreadsheetId}!${tab}`;
}

/**
 * Reads the tab again, checks the mapping against what's there now, and connects it. A mapping
 * made against columns that have since changed is refused, never saved half-right.
 */
export async function connectSheet(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  pick: { link: string; tab: string; mapping: Mapping; headers: readonly string[] },
): Promise<string> {
  const read = await readSheet(deps, setup, loginId, pick.link, pick.tab);
  const now = read.preview.columns.map((c) => c.header);
  if (now.length !== pick.headers.length || now.some((h, i) => h !== pick.headers[i])) {
    throw new ConnectError("The sheet's columns changed since you read them. Read them again.");
  }
  const blocking = checkMapping(read.preview, pick.mapping).find((p) => p.blocking);
  if (blocking) throw new ConnectError(blocking.message);
  return connectSource(deps, setup, brandId, loginId, {
    id: sheetSourceId(read.spreadsheetId, read.tab),
    name: read.tabs.length > 1 ? `${read.title}: ${read.tab}` : read.title,
    config: {
      spreadsheetId: read.spreadsheetId,
      range: tabRange(read.tab),
      ...mappingColumns(read.preview, pick.mapping),
    },
  });
}
