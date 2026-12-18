// The report file Microsoft Advertising hands back: a ZIP archive holding one CSV. Read with Node's
// own inflate, so the connector needs no archive library, and parsed as RFC 4180 CSV.

import { inflateRawSync } from "node:zlib";

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
/** No report is near this; a bigger entry is refused rather than inflated into memory. */
const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;

export class ReportFileError extends Error {
  override readonly name = "ReportFileError";
}

/** Whether the bytes start as a ZIP archive does. */
export function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === LOCAL_HEADER
  );
}

/**
 * The first file in a ZIP archive, inflated. Read through the central directory, whose sizes are
 * right even when the local header defers them to a data descriptor.
 */
export function firstZipEntry(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is the last 22 bytes, unless a comment (at most 65,535 bytes) follows it.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ReportFileError("the report file is not a complete ZIP archive");
  const entries = view.getUint16(end + 10, true);
  const central = view.getUint32(end + 16, true);
  if (entries === 0) throw new ReportFileError("the report archive is empty");
  if (central + 46 > bytes.length || view.getUint32(central, true) !== CENTRAL_HEADER) {
    throw new ReportFileError("the report archive's directory is damaged");
  }
  const method = view.getUint16(central + 10, true);
  const compressed = view.getUint32(central + 20, true);
  const size = view.getUint32(central + 24, true);
  const local = view.getUint32(central + 42, true);
  if (local + 30 > bytes.length || view.getUint32(local, true) !== LOCAL_HEADER) {
    throw new ReportFileError("the report archive's entry is damaged");
  }
  if (size > MAX_ENTRY_BYTES) throw new ReportFileError("the report file is too large");
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  if (start + compressed > bytes.length) {
    throw new ReportFileError("the report archive is cut short");
  }
  const data = bytes.subarray(start, start + compressed);
  if (method === 0) return data;
  if (method === 8)
    return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }));
  throw new ReportFileError(`the report archive uses compression method ${method}`);
}

/** The report's text: inflated from its archive if it's zipped, without a byte order mark. */
export function reportText(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(isZip(bytes) ? firstZipEntry(bytes) : bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** RFC 4180 CSV: quoted fields may hold commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (quoted) throw new ReportFileError("the report ends inside a quoted field");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // A blank line (the gap before a footer, or a trailing one) is no row.
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** The rows of a CSV with a header row, as records keyed by column name. */
export function csvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  return rows.map((cells) => {
    if (cells.length !== header.length) {
      throw new ReportFileError(
        `a report row has ${cells.length} fields where the header has ${header.length}`,
      );
    }
    return Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""]));
  });
}
