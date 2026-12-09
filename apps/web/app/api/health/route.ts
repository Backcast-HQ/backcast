// Liveness for Docker and Caddy health checks. Doesn't touch the database.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true });
}
