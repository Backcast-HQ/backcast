// Replays the fixtures as Microsoft Advertising answers them. Customer Management and Campaign
// Management answers are matched by URL and request body. Reports follow Microsoft's three steps:
// Submit answers a ReportRequestId, Poll answers Success with a download link (or none, when the
// window has no rows), and the link serves the report's CSV, zipped, holding the fixture's rows
// whose TimePeriod is inside the window asked for, as Microsoft would build it.

import { deflateRawSync } from "node:zlib";
import { csvRecords, parseCsv } from "../src/index.ts";

export interface Fixtures {
  customer: { url: string; bodyIncludes?: string[]; status?: number; body: unknown }[];
  token: unknown;
  /** Each report type's CSV, one line per element: the header, then rows. */
  reports: Record<string, string[]>;
}

export interface Seen {
  method: string;
  url: string;
  body: string;
  headers: Headers;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive holding one deflated file, as Microsoft's report downloads are. */
export function zipOf(name: string, text: string): Uint8Array {
  const data = new TextEncoder().encode(text);
  const packed = deflateRawSync(data);
  const file = new TextEncoder().encode(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(file.length, 28);
  central.writeUInt32LE(0, 42);
  const centralAt = local.length + file.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + file.length, 12);
  end.writeUInt32LE(centralAt, 16);
  return new Uint8Array(Buffer.concat([local, file, packed, central, file, end]));
}

const ymd = (d: { Day: number; Month: number; Year: number }) =>
  `${d.Year}-${String(d.Month).padStart(2, "0")}-${String(d.Day).padStart(2, "0")}`;

/** The report's CSV with only the rows inside the window, or null when none are. */
export function reportCsv(
  lines: readonly string[],
  window: { from: string; to: string },
): string | null {
  const [header, ...rows] = lines;
  const kept = rows.filter((line) => {
    const day = parseCsv(line)[0]?.[0] ?? "";
    return day >= window.from && day <= window.to;
  });
  if (kept.length === 0) return null;
  // Checked once here, so a broken fixture fails loudly rather than as a missing row.
  csvRecords([header, ...kept].join("\r\n"));
  return `\uFEFF${[header, ...kept].join("\r\n")}\r\n`;
}

const DOWNLOAD = "https://download.example/ReportDownloads/";

export function replay(fixtures: Fixtures) {
  const seen: Seen[] = [];
  const http = async (req: Request): Promise<Response> => {
    const body = await req.text();
    seen.push({ method: req.method, url: req.url, body, headers: req.headers });
    if (req.method === "POST" && req.url.endsWith("/oauth2/v2.0/token")) {
      return Response.json(fixtures.token);
    }
    if (req.method === "POST" && req.url.endsWith("/GenerateReport/Submit")) {
      const { ReportRequest: r } = JSON.parse(body);
      const id = Buffer.from(
        JSON.stringify([r.Type, ymd(r.Time.CustomDateRangeStart), ymd(r.Time.CustomDateRangeEnd)]),
      ).toString("base64url");
      return Response.json({ ReportRequestId: id });
    }
    if (req.method === "POST" && req.url.endsWith("/GenerateReport/Poll")) {
      const { ReportRequestId } = JSON.parse(body) as { ReportRequestId: string };
      const [type, from, to] = JSON.parse(Buffer.from(ReportRequestId, "base64url").toString());
      const csv = reportCsv(fixtures.reports[type] ?? [], { from, to });
      return Response.json({
        ReportRequestStatus: {
          ReportDownloadUrl: csv === null ? null : `${DOWNLOAD}${ReportRequestId}.zip?sv=demo`,
          Status: "Success",
        },
      });
    }
    if (req.method === "GET" && req.url.startsWith(DOWNLOAD)) {
      const id = req.url.slice(DOWNLOAD.length).split(".zip")[0] ?? "";
      const [type, from, to] = JSON.parse(Buffer.from(id, "base64url").toString());
      const csv = reportCsv(fixtures.reports[type] ?? [], { from, to }) ?? "";
      return new Response(zipOf(`${id}.csv`, csv), {
        headers: { "Content-Type": "application/zip" },
      });
    }
    const hit = fixtures.customer.find(
      (r) => r.url === req.url && (r.bodyIncludes ?? []).every((s) => body.includes(s)),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${body}`);
    return Response.json(hit.body, { status: hit.status ?? 200 });
  };
  return { http, seen };
}
