import { getBrand, getBrandLogo } from "@backcast/db";
import { appNow } from "../../../../lib/clock.ts";
import { getDb, getSystemDb } from "../../../../lib/db.ts";
import { logoResponse, noLogo } from "../../../../lib/logo-response.ts";
import { resolveShareLink } from "../../../../lib/shared-view.ts";
import { currentCustomHost } from "../../../../lib/workspace-session.ts";

/**
 * The brand's logo for a share link's page (ADR 0029). The token is checked as the page checks it,
 * so an unknown, revoked or expired link gets the same 404, but opening the logo isn't a view. It's
 * the brand's current logo, never stored (the proxy marks every /r/ answer no-store too).
 */
export async function GET(_request: Request, { params }: RouteContext<"/r/[token]/logo">) {
  const { token } = await params;
  const only = (await currentCustomHost())?.workspaceId ?? null;
  const scope = await resolveShareLink({ system: getSystemDb() }, token, appNow(), only);
  if (!scope) return noLogo();
  const logo = await getDb().tenant.withWorkspace(scope.workspaceId, async (tx) =>
    (await getBrand(tx, scope.brandId)) ? getBrandLogo(tx, scope.brandId) : null,
  );
  return logo ? logoResponse(logo, "none") : noLogo();
}
