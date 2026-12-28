// Unsubscribing from email a plugin sent outside a workspace (ADR 0059). A POST does it: the
// page's button, or a mail program's own Unsubscribe (RFC 8058), which sends no cookies and
// follows no redirect. A GET only goes to the page, since mail scanners open every link.
import { matchCustomHost } from "../../../../lib/custom-host.ts";
import { getSystemDb } from "../../../../lib/db.ts";
import { publicUrl } from "../../../../lib/workspace-hosts.ts";

const HEADERS = { "cache-control": "private, no-store" };

export async function GET(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  return toPage(request, (await params).token);
}

export async function POST(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await params;
  const { unsubscribe } = getSystemDb();
  const at = await matchCustomHost(request.headers.get("host"));
  // On a workspace's custom domain (ADR 0063), its own email's links alone, as their page is.
  const here = !at || (await unsubscribe.view(token))?.workspaceId === at.workspaceId;
  const stopped = here && (await unsubscribe.stop(token));
  if (await fromPage(request)) return toPage(request, token);
  return new Response(stopped ? "Unsubscribed." : "Not found.", {
    status: stopped ? 200 : 404,
    headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

/** 303, so the browser opens the page with a GET whatever was sent. On the same host as the form. */
async function toPage(request: Request, token: string): Promise<Response> {
  const path = `/unsubscribe/${encodeURIComponent(token)}`;
  const at = await matchCustomHost(request.headers.get("host"));
  const url = at ? new URL(path, at.origin) : publicUrl(path, request.url);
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
