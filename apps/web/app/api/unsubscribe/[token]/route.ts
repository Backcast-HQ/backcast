// Unsubscribing from email a plugin sent outside a workspace (ADR 0059). A POST does it: the
// page's button, or a mail program's own Unsubscribe (RFC 8058), which sends no cookies and
// follows no redirect. A GET only goes to the page, since mail scanners open every link.
import { getSystemDb } from "../../../../lib/db.ts";
import { publicUrl } from "../../../../lib/workspace-hosts.ts";

const HEADERS = { "cache-control": "private, no-store" };

export async function GET(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  return toPage(request, (await params).token);
}

export async function POST(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await params;
  const stopped = await getSystemDb().unsubscribe.stop(token);
  if (await fromPage(request)) return toPage(request, token);
  return new Response(stopped ? "Unsubscribed." : "Not found.", {
    status: stopped ? 200 : 404,
    headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

/** 303, so the browser opens the page with a GET whatever was sent. */
function toPage(request: Request, token: string): Response {
  const url = publicUrl(`/unsubscribe/${encodeURIComponent(token)}`, request.url);
  return new Response(null, { status: 303, headers: { ...HEADERS, location: url.toString() } });
}

async function fromPage(request: Request): Promise<boolean> {
  // The page's form is short; a body that says it's longer isn't read.
  if (Number(request.headers.get("content-length") ?? 0) > 1000) return false;
  try {
    return (await request.formData()).get("from") === "page";
  } catch {
    return false;
  }
}
