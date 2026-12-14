// Liveness for Docker and Caddy health checks. Doesn't touch the database. Also says which
// release is running, so an upgrade can be checked: the image sets BACKCAST_VERSION, and a build
// from a checkout reports "dev".
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true, version: process.env.BACKCAST_VERSION || "dev" });
}
