// GET /auth/sso/metadata/<provider>: what a customer's identity provider can be set up from (ADR
// 0064). Nothing in it is secret, and it's the same whether that provider is registered or not.
import { samlMetadata } from "@backcast/auth";
import { ssoServiceProvider } from "@backcast/db";
import { ssoOn } from "../../../../../lib/sso-on.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function GET(
  _request: Request,
  { params }: RouteContext<"/auth/sso/metadata/[providerId]">,
): Promise<Response> {
  const { providerId } = await params;
  if (!ssoOn() || !UUID.test(providerId)) return new Response("Not found", { status: 404 });
  return new Response(samlMetadata(ssoServiceProvider(providerId)), {
    headers: { "content-type": "application/samlmetadata+xml", "cache-control": "no-store" },
  });
}
